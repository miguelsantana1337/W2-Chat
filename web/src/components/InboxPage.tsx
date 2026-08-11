import { AlertTriangle, Check, Clock3, FileText, Loader2, LockKeyhole, MessageCircleMore, Pause, Play, Plus, Search, Send, Trash2, UserCheck, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api, ApiError } from "../api";
import type { InboxConversation, InboxTranscriptItem, QuickReply, WorkspaceMember } from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";

interface Props { notify: (message: string, tone?: "success" | "error") => void; onUnauthorized: () => void; canManageQuickReplies?: boolean; }

export function InboxPage({ notify, onUnauthorized, canManageQuickReplies = false }: Props) {
  const [items, setItems] = useState<InboxConversation[]>([]);
  const [selected, setSelected] = useState<InboxConversation | null>(null);
  const [transcript, setTranscript] = useState<InboxTranscriptItem[]>([]);
  const [quickReplies, setQuickReplies] = useState<QuickReply[]>([]);
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [status, setStatus] = useState("open");
  const [unassigned, setUnassigned] = useState(false);
  const [assignedTo, setAssignedTo] = useState("");
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [policy, setPolicy] = useState<{ decision: string; reason: string } | null>(null);
  const [commandId, setCommandId] = useState(() => crypto.randomUUID());
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [quickManager, setQuickManager] = useState(false);
  const [quickSearch, setQuickSearch] = useState("");
  const [quickForm, setQuickForm] = useState({ id: "", name: "", shortcut: "", body: "" });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [conversations, replies, membership] = await Promise.all([
        api.inboxConversations({ status: status || undefined, unassigned: unassigned ? "true" : undefined, assignedTo: assignedTo || undefined }),
        api.quickReplies(), api.members(),
      ]);
      setItems(conversations.items); setQuickReplies(replies); setMembers(membership.members.filter((member) => member.status === "active"));
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) onUnauthorized();
      else notify(error instanceof Error ? error.message : "Falha ao carregar inbox.", "error");
    } finally { setLoading(false); }
  }, [assignedTo, notify, onUnauthorized, status, unassigned]);

  useEffect(() => { void load(); }, [load]);

  async function openConversation(conversation: InboxConversation) {
    setBusy(true);
    try {
      const [history, decision] = await Promise.all([api.inboxTranscript(conversation.id), api.inboxPolicy(conversation.id)]);
      await api.markInboxRead(conversation.id);
      setSelected({ ...conversation, unread_count: 0 }); setTranscript([...history.items].reverse()); setPolicy(decision);
      setItems((current) => current.map((item) => item.id === conversation.id ? { ...item, unread_count: 0 } : item));
    } catch (error) { notify(error instanceof Error ? error.message : "Falha ao abrir conversa.", "error"); }
    finally { setBusy(false); }
  }

  async function take() {
    if (!selected) return; setBusy(true);
    try { const updated = await api.takeInboxConversation(selected.id, selected.revision); setSelected({ ...selected, ...updated }); notify("Conversa assumida; automação pausada.", "success"); }
    catch (error) { handleConflict(error); } finally { setBusy(false); }
  }

  async function updateControl(input: { status?: string; assignedTo?: string | null }) {
    if (!selected) return; setBusy(true);
    try { const updated = await api.updateInboxConversation(selected.id, { ...input, expectedRevision: selected.revision, commandId: crypto.randomUUID() }); setSelected({ ...selected, ...updated }); await load(); }
    catch (error) { handleConflict(error); } finally { setBusy(false); }
  }

  function handleConflict(error: unknown) {
    if (error instanceof ApiError && error.code === "CONVERSATION_REVISION_CONFLICT") notify("A conversa mudou. Reabra para carregar o estado atual.", "error");
    else notify(error instanceof Error ? error.message : "Operação não concluída.", "error");
  }

  async function sendReply() {
    if (!selected || !body.trim()) return; setBusy(true);
    try { await api.sendInboxReply(selected.id, body, commandId); setBody(""); setCommandId(crypto.randomUUID()); notify("Resposta enfileirada na outbox.", "success"); const history = await api.inboxTranscript(selected.id); setTranscript([...history.items].reverse()); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao responder; tente novamente com o mesmo comando.", "error"); }
    finally { setBusy(false); }
  }

  async function saveNote() {
    if (!selected || !note.trim()) return; setBusy(true);
    try { await api.addInboxNote(selected.id, note); setNote(""); const history = await api.inboxTranscript(selected.id); setTranscript([...history.items].reverse()); notify("Nota adicionada somente ao histórico interno.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao salvar nota.", "error"); } finally { setBusy(false); }
  }

  async function resume(action: "continue" | "end" | "start_flow") {
    if (!selected) return;
    const executionId = action !== "start_flow" ? window.prompt("ID da execução em handoff (deixe vazio para encerrar sem execução):") || undefined : undefined;
    const flowId = action === "start_flow" ? window.prompt("ID do fluxo publicado:") || undefined : undefined;
    if (action === "continue" && !executionId) return;
    setBusy(true);
    try { const updated = await api.resumeInboxAutomation(selected.id, { expectedRevision: selected.revision, action, executionId, flowId }); setSelected({ ...selected, ...updated }); notify("Controle da automação atualizado.", "success"); }
    catch (error) { handleConflict(error); } finally { setBusy(false); }
  }

  async function openMedia(item: InboxTranscriptItem) {
    if (!item.media) return;
    try { window.open((await api.mediaAccess(item.media.id)).url, "_blank", "noopener,noreferrer"); }
    catch (error) { notify(error instanceof Error ? error.message : "Mídia indisponível.", "error"); }
  }

  async function saveQuickReply() {
    if (!quickForm.name || !quickForm.shortcut || !quickForm.body) return;
    setBusy(true);
    try {
      if (quickForm.id) await api.updateQuickReply(quickForm.id, { name: quickForm.name, shortcut: quickForm.shortcut, body: quickForm.body });
      else await api.createQuickReply({ name: quickForm.name, shortcut: quickForm.shortcut, body: quickForm.body, sortOrder: quickReplies.length * 10 + 100 });
      setQuickReplies(await api.quickReplies()); setQuickForm({ id: "", name: "", shortcut: "", body: "" });
      notify("Resposta rápida salva.", "success");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha ao salvar resposta rápida.", "error"); }
    finally { setBusy(false); }
  }

  if (loading && items.length === 0) return <PageLoader />;
  return <section className="inbox-page">
    <header className="inbox-header"><div><span className="eyebrow">Atendimento humano</span><h1>Inbox</h1></div><div>{canManageQuickReplies ? <button className="button button--secondary" onClick={() => setQuickManager(true)}><MessageCircleMore size={15} />Respostas rápidas</button> : null}<select aria-label="Estado da conversa" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Todos</option><option value="open">Abertas</option><option value="pending">Pendentes</option><option value="closed">Fechadas</option><option value="blocked">Bloqueadas</option></select><label><input type="checkbox" checked={unassigned} onChange={(event) => setUnassigned(event.target.checked)} />Sem responsável</label><select aria-label="Responsável" value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)}><option value="">Qualquer responsável</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.displayName || member.userId.slice(0, 8)}</option>)}</select></div></header>
    <div className="inbox-layout"><aside className="conversation-list">{items.length === 0 ? <EmptyState title="Inbox em dia" copy="Nenhuma conversa corresponde aos filtros." /> : items.map((conversation) => <button key={conversation.id} className={selected?.id === conversation.id ? "conversation--selected" : ""} onClick={() => void openConversation(conversation)}><span className="avatar"><MessageCircleMore size={17} /></span><span><strong>{conversation.contact.display_name || "Contato"}</strong><small>{conversation.last_message?.content.text || "Sem prévia de texto"}</small><em>{conversation.assigned_to ? "Atribuída" : "Sem responsável"} · {conversation.status}</em></span><time>{formatDate(conversation.last_message_at, true)}</time>{conversation.unread_count > 0 ? <b aria-label={`${conversation.unread_count} não lidas`}>{conversation.unread_count}</b> : null}</button>)}</aside>
      <main className="transcript-panel">{!selected ? <EmptyState title="Selecione uma conversa" copy="O transcript, estados de entrega e controles aparecerão aqui." /> : <>
        <header><div><strong>{selected.contact.display_name || "Contato"}</strong><small>@{selected.channel.username || "instagram"} · r{selected.revision}</small></div><div><select aria-label="Atribuir conversa" value={selected.assigned_to || ""} onChange={(event) => void updateControl({ assignedTo: event.target.value || null })}><option value="">Sem responsável</option>{members.map((member) => <option key={member.userId} value={member.userId}>{member.displayName || member.userId.slice(0, 8)}</option>)}</select><select aria-label="Alterar estado" value={selected.status} onChange={(event) => void updateControl({ status: event.target.value })}><option value="open">Aberta</option><option value="pending">Pendente</option><option value="closed">Fechada</option><option value="blocked">Bloqueada</option></select><button className="button button--secondary" onClick={() => void take()}><UserCheck size={15} />Assumir</button><button className="icon-button" aria-label="Fechar conversa" onClick={() => setSelected(null)}><X size={17} /></button></div></header>
        {selected.automation_status === "paused_by_human" ? <div className="automation-control"><Pause size={16} /><span><strong>Automação pausada por atendimento humano</strong><small>{selected.automation_pause_reason || "human_takeover"}</small></span><button onClick={() => void resume("continue")}><Play size={14} />Continuar</button><button onClick={() => void resume("end")}><Check size={14} />Encerrar</button><button onClick={() => void resume("start_flow")}><Play size={14} />Novo fluxo</button></div> : null}
        <div className="transcript">{transcript.map((item) => <article key={`${item.kind}-${item.id}`} className={`message-bubble message-bubble--${item.kind} message-bubble--${item.sender_type}`}><header><strong>{item.kind === "note" ? "Nota interna" : item.kind === "system" ? "Sistema" : item.sender_type}</strong><time>{formatDate(item.provider_occurred_at || item.created_at, true)}</time></header><p>{String(item.content.text || item.content.action || "Evento")}</p>{item.media ? <button className="button button--secondary" onClick={() => void openMedia(item)}><FileText size={14} />Abrir mídia privada</button> : null}<footer>{item.status === "failed" ? <AlertTriangle size={12} /> : item.status === "queued" ? <Clock3 size={12} /> : <Check size={12} />}{item.status}{item.flow_execution_id ? <code>{item.flow_execution_id.slice(0, 8)}</code> : null}</footer></article>)}</div>
        <div className="internal-note"><LockKeyhole size={15} /><input aria-label="Nota interna" value={note} onChange={(event) => setNote(event.target.value)} placeholder="Nota visível somente para a equipe" /><button disabled={!note.trim() || busy} onClick={() => void saveNote()}>Adicionar nota</button></div>
        <footer className="inbox-composer"><div className={`policy-state policy-state--${policy?.decision || "unknown"}`}>{policy?.decision === "allowed" ? <Check size={14} /> : <AlertTriangle size={14} />}{policy?.decision === "allowed" ? "Envio permitido" : `Envio restrito: ${policy?.reason || "verificando"}`}</div><div className="quick-reply-strip">{quickReplies.map((reply) => <button key={reply.id} title={reply.shortcut} onClick={() => setBody(reply.body)}>{reply.name}</button>)}</div><textarea aria-label="Resposta humana" value={body} onChange={(event) => setBody(event.target.value)} placeholder="Digite e revise antes de enviar…" /><button className="button button--primary" disabled={!body.trim() || busy || policy?.decision !== "allowed"} onClick={() => void sendReply()}>{busy ? <Loader2 className="spin" size={15} /> : <Send size={15} />}Enviar pela outbox</button></footer>
      </>}</main>
    </div>
    {quickManager ? <aside className="quick-manager" aria-label="Gerenciar respostas rápidas"><header><strong>Respostas rápidas compartilhadas</strong><button className="icon-button" aria-label="Fechar" onClick={() => setQuickManager(false)}><X size={16} /></button></header><label><Search size={14} /><input aria-label="Buscar resposta rápida" value={quickSearch} onChange={(event) => setQuickSearch(event.target.value)} placeholder="Buscar por nome, atalho ou texto" /></label><div>{quickReplies.filter((reply) => `${reply.name} ${reply.shortcut} ${reply.body}`.toLowerCase().includes(quickSearch.toLowerCase())).map((reply) => <article key={reply.id}><button onClick={() => setQuickForm({ id: reply.id, name: reply.name, shortcut: reply.shortcut, body: reply.body })}><strong>{reply.name}</strong><small>{reply.shortcut}</small><p>{reply.body}</p></button><button className="icon-button" aria-label={`Arquivar ${reply.name}`} onClick={async () => { await api.updateQuickReply(reply.id, { archived: true }); setQuickReplies(await api.quickReplies()); }}><Trash2 size={14} /></button></article>)}</div><footer><input aria-label="Nome da resposta" value={quickForm.name} onChange={(event) => setQuickForm((current) => ({ ...current, name: event.target.value }))} placeholder="Nome" /><input aria-label="Atalho da resposta" value={quickForm.shortcut} onChange={(event) => setQuickForm((current) => ({ ...current, shortcut: event.target.value }))} placeholder="/atalho" /><textarea aria-label="Texto da resposta" value={quickForm.body} onChange={(event) => setQuickForm((current) => ({ ...current, body: event.target.value }))} placeholder="Texto aprovado; variáveis {{contact.campo}} são validadas no envio." /><button className="button button--primary" disabled={busy} onClick={() => void saveQuickReply()}><Plus size={15} />{quickForm.id ? "Atualizar" : "Criar"}</button></footer></aside> : null}
    {busy ? <div className="page-busy" aria-live="polite"><Loader2 className="spin" size={18} />Atualizando</div> : null}
  </section>;
}
