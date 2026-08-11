import { History, Loader2, Play, RotateCcw, Send, ShieldCheck, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";

import { api } from "../api";
import type { FlowDraft, FlowSimulationResult, FlowTestRecipient, FlowVersionSummary } from "../types";
import { formatDate } from "./ui";

type Mode = "history" | "simulator" | "real-test";

interface Props {
  mode: Mode;
  flow: FlowDraft;
  onClose: () => void;
  onRollback: (flow: FlowDraft) => void;
  notify: (message: string, tone?: "success" | "error") => void;
}

function parseLines(value: string) {
  return value.split("\n").map((item) => item.trim()).filter(Boolean).map((item) => {
    try { return JSON.parse(item) as unknown; } catch { return item; }
  });
}

export function FlowReleasePanel({ mode, flow, onClose, onRollback, notify }: Props) {
  const [history, setHistory] = useState<FlowVersionSummary[]>([]);
  const [recipients, setRecipients] = useState<FlowTestRecipient[]>([]);
  const [inputs, setInputs] = useState("");
  const [identityId, setIdentityId] = useState("");
  const [simulation, setSimulation] = useState<FlowSimulationResult | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (mode === "history") void api.flowHistory(flow.id).then(setHistory).catch((error: Error) => notify(error.message, "error"));
    if (mode === "real-test") void api.flowTestRecipients().then(setRecipients).catch((error: Error) => notify(error.message, "error"));
  }, [flow.id, mode, notify]);

  async function rollback(version: FlowVersionSummary) {
    if (!window.confirm(`Publicar uma nova versão baseada na versão ${version.version_number}? O histórico existente será preservado.`)) return;
    setBusy(true);
    try {
      const updated = await api.rollbackFlow(flow.id, version.id, flow.draft_revision);
      onRollback(updated);
      setHistory(await api.flowHistory(flow.id));
      notify(`Rollback publicado como nova versão.`, "success");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha no rollback.", "error"); }
    finally { setBusy(false); }
  }

  async function runSimulation() {
    setBusy(true);
    try { setSimulation(await api.simulateFlow(flow.id, {}, parseLines(inputs))); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha na simulação.", "error"); }
    finally { setBusy(false); }
  }

  async function authorize() {
    setBusy(true);
    try {
      await api.authorizeFlowTestRecipient(identityId);
      setRecipients(await api.flowTestRecipients());
      setIdentityId("");
      notify("Identidade autorizada somente para testes reais.", "success");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha na autorização.", "error"); }
    finally { setBusy(false); }
  }

  async function runRealTest(recipient: FlowTestRecipient) {
    if (!window.confirm("Este teste enviará mensagens reais para a identidade autorizada. Continuar?")) return;
    setBusy(true);
    try {
      const execution = await api.startControlledFlowTest(flow.id, recipient.id);
      notify(`Teste real iniciado (${execution.id.slice(0, 8)}).`, "success");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha no teste real.", "error"); }
    finally { setBusy(false); }
  }

  async function revoke(recipient: FlowTestRecipient) {
    setBusy(true);
    try {
      await api.revokeFlowTestRecipient(recipient.id);
      setRecipients(await api.flowTestRecipients());
      notify("Autorização de teste revogada.", "success");
    } catch (error) { notify(error instanceof Error ? error.message : "Falha ao revogar.", "error"); }
    finally { setBusy(false); }
  }

  return (
    <aside className="release-panel" aria-label={mode === "history" ? "Histórico de versões" : mode === "simulator" ? "Simulador" : "Teste real controlado"}>
      <header>
        <div>{mode === "history" ? <History size={18} /> : mode === "simulator" ? <Play size={18} /> : <ShieldCheck size={18} />}<strong>{mode === "history" ? "Histórico" : mode === "simulator" ? "Simulador determinístico" : "Teste real controlado"}</strong></div>
        <button className="icon-button" onClick={onClose} aria-label="Fechar painel"><X size={17} /></button>
      </header>

      {mode === "history" ? <div className="release-panel__body">
        <p>Versões publicadas são imutáveis. Um rollback cria e publica um novo snapshot.</p>
        {history.length === 0 ? <small>Nenhuma versão publicada.</small> : history.map((version) => <article key={version.id} className="version-card">
          <div><strong>Versão {version.version_number}</strong><time>{formatDate(version.published_at, true)}</time></div>
          <p>{version.change_summary || "Publicação sem resumo"}</p><code>{version.content_hash.slice(0, 12)}</code>
          <button className="button button--secondary" disabled={busy || flow.published_version_id === version.id} onClick={() => void rollback(version)}><RotateCcw size={15} />Usar como nova versão</button>
        </article>)}
      </div> : null}

      {mode === "simulator" ? <div className="release-panel__body">
        <p>Não cria contato, fila, envio nem métrica. Cada linha abaixo representa uma resposta; JSON válido preserva tipos.</p>
        <label className="field"><span>Respostas em ordem</span><textarea rows={7} value={inputs} onChange={(event) => setInputs(event.target.value)} placeholder={'Maria\n"maria@exemplo.com"'} /></label>
        <button className="button button--primary" disabled={busy} onClick={() => void runSimulation()}>{busy ? <Loader2 className="spin" size={15} /> : <Play size={15} />}Executar do início</button>
        {simulation ? <section className="simulation-result"><strong>Resultado: {simulation.boundary}</strong>{simulation.trace.map((item) => <button key={item.sequence} onClick={() => undefined}><span>{item.sequence}</span><div><strong>{item.nodeType}</strong><small>{item.event}{item.port ? ` → ${item.port}` : ""}</small></div></button>)}{simulation.errors.map((error) => <p role="alert" key={`${error.code}-${error.nodeId}`}>{error.code}: {error.message}</p>)}</section> : null}
      </div> : null}

      {mode === "real-test" ? <div className="release-panel__body">
        <div className="danger-note"><ShieldCheck size={18} /><div><strong>Envio real, claramente marcado como teste</strong><p>Somente uma identidade previamente autorizada pode receber. A execução usa a versão publicada e grava <code>is_test=true</code>.</p></div></div>
        <label className="field"><span>ID da identidade de contato</span><input value={identityId} onChange={(event) => setIdentityId(event.target.value)} placeholder="UUID interno da identidade" /></label>
        <button className="button button--secondary" disabled={busy || identityId.length < 36} onClick={() => void authorize()}><ShieldCheck size={15} />Autorizar identidade</button>
        {recipients.filter((item) => !item.revoked_at).map((recipient) => <article className="recipient-card" key={recipient.id}><div><strong>{recipient.contacts?.display_name || recipient.contact_identities?.username || "Identidade autorizada"}</strong><small>@{recipient.channel_accounts?.username || "conta conectada"}</small></div><button className="button button--primary" disabled={busy} onClick={() => void runRealTest(recipient)}><Send size={15} />Enviar teste real</button><button className="icon-button" aria-label="Revogar autorização" disabled={busy} onClick={() => void revoke(recipient)}><Trash2 size={15} /></button></article>)}
      </div> : null}
    </aside>
  );
}
