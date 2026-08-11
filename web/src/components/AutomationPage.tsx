import { AlertTriangle, Check, ChevronRight, Flag, GitBranch, Loader2, MessageCircleMore, Pause, Play, Plus, Search, Send, ShieldCheck, Target, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api, ApiError } from "../api";
import type { AutomationCampaign, AutomationCapabilityAccount, AutomationTrigger, ExecutionDetail, FlowListItem } from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";

interface Props { notify: (message: string, tone?: "success" | "error") => void; onUnauthorized: () => void; }

const defaultConfig = { matchMode: "contains", keywords: ["quero"], normalization: { caseInsensitive: true, accentInsensitive: true }, mediaScope: { mode: "all" } };
const triggerTypeOptions: Array<{ value: AutomationTrigger["type"]; label: string; capability: "commentKeyword" | "directKeyword" | "postback" }> = [
  { value: "comment_keyword", label: "Comentário por palavra", capability: "commentKeyword" },
  { value: "dm_keyword", label: "DM por palavra", capability: "directKeyword" },
  { value: "dm_catch_all", label: "Fallback da DM", capability: "directKeyword" },
  { value: "postback", label: "Postback", capability: "postback" },
];

export function AutomationPage({ notify, onUnauthorized }: Props) {
  const [campaigns, setCampaigns] = useState<AutomationCampaign[]>([]);
  const [triggers, setTriggers] = useState<AutomationTrigger[]>([]);
  const [flows, setFlows] = useState<FlowListItem[]>([]);
  const [channelId, setChannelId] = useState("");
  const [channelCapabilities, setChannelCapabilities] = useState<AutomationCapabilityAccount | null>(null);
  const [beta, setBeta] = useState<Record<string, unknown> | null>(null);
  const [blocked, setBlocked] = useState("");
  const [busy, setBusy] = useState(false);
  const [campaignName, setCampaignName] = useState("");
  const [reentryMode, setReentryMode] = useState<"once" | "every_event" | "after_duration">("once");
  const [triggerForm, setTriggerForm] = useState({ campaignId: "", flowId: "", type: "comment_keyword" as AutomationTrigger["type"], priority: 100, keywords: "quero, cupom", examples: "QUERO participar\nolá" });
  const [preview, setPreview] = useState<Array<{ example: string; matched: boolean; keyword?: string | null }>>([]);
  const [executionId, setExecutionId] = useState("");
  const [execution, setExecution] = useState<ExecutionDetail | null>(null);
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [overview, flowItems, connection, capabilityAccounts] = await Promise.all([
        api.automationOverview(), api.flows(), api.metaConnection(), api.automationCapabilities(),
      ]);
      setCampaigns(overview.campaigns); setTriggers(overview.triggers); setBeta(overview.beta); setFlows(flowItems.filter((flow) => flow.published_version_id));
      const nextChannelId = connection.connection?.id ?? "";
      const nextCapabilities = capabilityAccounts.find((account) => account.id === nextChannelId) ?? null;
      const allowedTypes = triggerTypeOptions.filter((option) => nextCapabilities?.capabilities[option.capability]);
      setChannelId(nextChannelId); setChannelCapabilities(nextCapabilities);
      setTriggerForm((current) => allowedTypes.some((option) => option.value === current.type) || !allowedTypes[0]
        ? current : { ...current, type: allowedTypes[0].value });
      setBlocked("");
    } catch (error) {
      if (error instanceof ApiError && ["BETA_FEATURE_DISABLED", "BETA_WORKSPACE_DISABLED"].includes(error.code ?? "")) setBlocked(error.message);
      else if (error instanceof ApiError && error.status === 401) onUnauthorized();
      else notify(error instanceof Error ? error.message : "Falha ao carregar automações.", "error");
    } finally { setBusy(false); }
  }, [notify, onUnauthorized]);
  useEffect(() => { void load(); }, [load]);

  const availableTriggerTypes = triggerTypeOptions.filter((option) => channelCapabilities?.capabilities[option.capability]);

  function triggerConfig() {
    if (triggerForm.type === "dm_catch_all") return { mode: "inbox_or_flow" };
    if (triggerForm.type === "postback") return { payload: triggerForm.keywords.split(",")[0]?.trim() || "option" };
    return { ...defaultConfig, keywords: triggerForm.keywords.split(",").map((item) => item.trim()).filter(Boolean) };
  }

  async function createCampaign() {
    if (!campaignName.trim()) return; setBusy(true);
    try { await api.createAutomationCampaign({ name: campaignName.trim(), reentryPolicy: reentryMode === "after_duration" ? { mode: reentryMode, durationSeconds: 86_400 } : { mode: reentryMode } }); setCampaignName(""); await load(); notify("Campanha draft criada.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao criar campanha.", "error"); } finally { setBusy(false); }
  }

  async function previewRule() {
    try { setPreview(await api.previewTrigger(triggerForm.type, triggerConfig(), triggerForm.examples.split("\n").filter(Boolean))); }
    catch (error) { notify(error instanceof Error ? error.message : "Regra inválida.", "error"); }
  }

  async function createTrigger() {
    if (!triggerForm.campaignId || !triggerForm.flowId || !channelId) return; setBusy(true);
    try { await api.createAutomationTrigger({ campaignId: triggerForm.campaignId, flowId: triggerForm.flowId,
      channelAccountId: channelId, type: triggerForm.type, config: triggerConfig(), priority: triggerForm.priority });
      await load(); notify("Trigger draft criado; publique ou ative a campanha para fixar a versão.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao criar trigger.", "error"); } finally { setBusy(false); }
  }

  async function campaignAction(campaign: AutomationCampaign, action: "activate" | "active" | "paused" | "completed" | "archived") {
    setBusy(true); try {
      if (action === "activate") await api.activateAutomationCampaign(campaign.id); else await api.transitionAutomationCampaign(campaign.id, action);
      await load(); notify("Lifecycle da campanha atualizado.", "success");
    } catch (error) { notify(error instanceof Error ? error.message : "Transição inválida.", "error"); } finally { setBusy(false); }
  }

  async function explainExecution() {
    setBusy(true); try { setExecution(await api.executionDetail(executionId)); }
    catch (error) { notify(error instanceof Error ? error.message : "Execução não encontrada.", "error"); } finally { setBusy(false); }
  }

  if (blocked) return <section className="page page--narrow"><header className="page-header"><div><span className="eyebrow">Beta controlado</span><h1>Automações</h1><p>{blocked}</p></div></header><div className="notice-card"><ShieldCheck size={22} /><strong>Acesso revogável por workspace</strong><p>A W2 precisa habilitar <code>betaProgram</code> e concluir o registro operacional do piloto. Builder e runtime continuam com flags próprias.</p></div></section>;
  if (!beta && busy) return <PageLoader />;
  return <section className="page automation-page">
    <header className="page-header"><div><span className="eyebrow">Beta · Sprint 13</span><h1>Campanhas e gatilhos</h1><p>Regras explicáveis, versões fixas e reentrada controlada.</p></div><button className="button button--secondary" onClick={() => setFeedbackOpen(true)}><Flag size={15} />Feedback ou incidente</button></header>
    <div className="beta-banner"><ShieldCheck size={18} /><span><strong>{channelCapabilities?.rolloutMode === "ga" ? "Rollout GA controlado" : "Piloto ativo"}</strong><small>Owner operacional: {String(beta?.operational_owner_user_id ?? "não informado")} · suporte: {String(beta?.support_channel ?? "não informado")}</small></span><em>{channelCapabilities?.rolloutMode === "ga" ? "App Review obrigatório" : "Revogação imediata"}</em></div>
    <div className="automation-grid"><section className="settings-section"><header className="section-heading"><div><Target size={18} /><span><strong>1. Campanhas</strong><small>Lifecycle e versão de regras</small></span></div></header><div className="campaign-create"><input aria-label="Nome da campanha" value={campaignName} onChange={(event) => setCampaignName(event.target.value)} placeholder="Nome da campanha" /><select aria-label="Política de reentrada" value={reentryMode} onChange={(event) => setReentryMode(event.target.value as typeof reentryMode)}><option value="once">Nunca repetir</option><option value="after_duration">Após 24 horas</option><option value="every_event">Novo evento elegível</option></select><button className="button button--primary" onClick={() => void createCampaign()}><Plus size={15} />Criar draft</button></div><div className="campaign-cards">{campaigns.length === 0 ? <EmptyState title="Nenhuma campanha" copy="Crie um draft, associe os gatilhos e ative." /> : campaigns.map((campaign) => <article key={campaign.id}><header><div><strong>{campaign.name}</strong><small>{campaign.current_version_id ? "Snapshot fixado" : "Sem versão"}</small></div><span className={`flow-status flow-status--${campaign.status}`}>{campaign.status}</span></header><p>Reentrada: {String(campaign.reentry_policy.mode)}</p><div>{["draft","paused","scheduled"].includes(campaign.status) ? <button onClick={() => void campaignAction(campaign, "activate")}><Play size={13} />Ativar versão</button> : null}{campaign.status === "active" ? <button onClick={() => void campaignAction(campaign, "paused")}><Pause size={13} />Pausar entradas</button> : null}{campaign.status === "paused" ? <button onClick={() => void campaignAction(campaign, "active")}><Play size={13} />Retomar</button> : null}{!(["completed","archived"].includes(campaign.status)) ? <button onClick={() => void campaignAction(campaign, "completed")}><Check size={13} />Concluir</button> : null}</div></article>)}</div></section>
      <section className="settings-section"><header className="section-heading"><div><GitBranch size={18} /><span><strong>2. Trigger configurável</strong><small>Somente capabilities disponíveis para o canal e o estágio de rollout</small></span></div></header>{availableTriggerTypes.length === 0 ? <div className="notice-card"><AlertTriangle size={20} /><strong>Nenhuma capability comercial aprovada</strong><p>No rollout GA, opções sem App Review aprovado, teste live e evidência não são apresentadas nem executadas.</p></div> : <div className="trigger-form"><select aria-label="Campanha do trigger" value={triggerForm.campaignId} onChange={(event) => setTriggerForm((current) => ({ ...current, campaignId: event.target.value }))}><option value="">Escolha a campanha</option>{campaigns.filter((campaign) => ["draft","paused","scheduled"].includes(campaign.status)).map((campaign) => <option key={campaign.id} value={campaign.id}>{campaign.name}</option>)}</select><select aria-label="Fluxo publicado" value={triggerForm.flowId} onChange={(event) => setTriggerForm((current) => ({ ...current, flowId: event.target.value }))}><option value="">Escolha o fluxo publicado</option>{flows.map((flow) => <option key={flow.id} value={flow.id}>{flow.name}</option>)}</select><select aria-label="Tipo do trigger" value={triggerForm.type} onChange={(event) => setTriggerForm((current) => ({ ...current, type: event.target.value as AutomationTrigger["type"] }))}>{availableTriggerTypes.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select><input aria-label="Palavras permitidas ou payload" value={triggerForm.keywords} onChange={(event) => setTriggerForm((current) => ({ ...current, keywords: event.target.value }))} /><textarea aria-label="Exemplos para preview" value={triggerForm.examples} onChange={(event) => setTriggerForm((current) => ({ ...current, examples: event.target.value }))} /><div><button className="button button--secondary" onClick={() => void previewRule()}><Search size={14} />Testar exemplos</button><button className="button button--primary" disabled={!channelId} onClick={() => void createTrigger()}><Plus size={14} />Criar trigger</button></div></div>}{preview.length > 0 ? <div className="trigger-preview">{preview.map((item) => <p key={item.example}>{item.matched ? <Check size={13} /> : <X size={13} />}<span>{item.example}</span><strong>{item.matched ? `Corresponde${item.keyword ? `: ${item.keyword}` : ""}` : "Não corresponde"}</strong></p>)}</div> : null}<div className="trigger-list">{triggers.map((trigger) => <article key={trigger.id}><span>{trigger.priority}</span><div><strong>{trigger.type}</strong><small>{trigger.current_version_id ? `Versão ${trigger.trigger_versions?.version_number ?? "publicada"}` : "Draft"}</small></div><button className="button button--secondary" disabled={trigger.is_active} onClick={async () => { try { await api.publishAutomationTrigger(trigger.id); await load(); } catch (error) { notify(error instanceof Error ? error.message : "Conflito de regra.", "error"); } }}>Publicar regra</button></article>)}</div></section>
    </div>
    <section className="settings-section execution-explainer"><header className="section-heading"><div><MessageCircleMore size={18} /><span><strong>Explicar execução</strong><small>Ledger, porta, espera, retry e correlação</small></span></div></header><div className="execution-search"><input aria-label="ID de correlação da execução" value={executionId} onChange={(event) => setExecutionId(event.target.value)} placeholder="UUID da execução" /><button className="button button--primary" disabled={executionId.length < 36 || busy} onClick={() => void explainExecution()}><Search size={15} />Localizar</button></div>{execution ? <div className="execution-detail"><header><strong>{execution.execution.status}</strong><span>Nó atual: {execution.execution.current_node_id}</span>{execution.execution.wait_reason ? <em>Espera: {execution.execution.wait_reason} · {String(execution.execution.wake_at)}</em> : null}{execution.execution.failure_code ? <em>Falha: {execution.execution.failure_code}</em> : null}</header>{execution.routingDecision ? <p><Target size={14} />Roteamento: {String(execution.routingDecision.reason)} · regra {String(execution.routingDecision.trigger_version_id)}</p> : null}{execution.events.map((event) => <article key={event.id}><span>{event.sequence}</span><div><strong>{event.event_type}</strong><small>{event.node_id || "sistema"} · {formatDate(event.occurred_at, true)}</small><code>{JSON.stringify(event.output_summary)}</code></div><ChevronRight size={14} /></article>)}{execution.jobs.map((job, index) => <p key={`job-${index}`}><Loader2 size={13} />Job: {String(job.status)} · tentativas {String(job.attempts)}</p>)}{execution.outbox.map((command, index) => <p key={`outbox-${index}`}><Send size={13} />Outbox: {String(command.status)} · tentativas {String(command.attempts)}</p>)}</div> : null}</section>
    {feedbackOpen ? <FeedbackDialog busy={busy} onClose={() => setFeedbackOpen(false)} onSubmit={async (input) => { setBusy(true); try { await api.reportBetaFeedback(input); setFeedbackOpen(false); notify("Item ligado ao Sprint 13 e à versão do produto.", "success"); } catch (error) { notify(error instanceof Error ? error.message : "Falha ao registrar.", "error"); } finally { setBusy(false); } }} /> : null}
    {busy ? <div className="page-busy"><Loader2 className="spin" size={17} />Atualizando</div> : null}
  </section>;
}

function FeedbackDialog({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (input: { kind: "feedback" | "incident"; severity: "low" | "medium" | "high" | "critical"; title: string; description: string; productVersion: string }) => Promise<void> }) {
  const [form, setForm] = useState({ kind: "feedback" as const, severity: "medium" as const, title: "", description: "", productVersion: "platform-v1-beta" });
  return <div className="dialog-backdrop"><section className="dialog-card"><h2>Feedback do beta</h2><p>Classifique e relacione o item à versão atual; incidentes críticos entram na trilha operacional.</p><div className="form-grid"><label className="field"><span>Tipo</span><select value={form.kind} onChange={(event) => setForm((current) => ({ ...current, kind: event.target.value as typeof form.kind }))}><option value="feedback">Feedback</option><option value="incident">Incidente</option></select></label><label className="field"><span>Severidade</span><select value={form.severity} onChange={(event) => setForm((current) => ({ ...current, severity: event.target.value as typeof form.severity }))}><option value="low">Baixa</option><option value="medium">Média</option><option value="high">Alta</option><option value="critical">Crítica</option></select></label><label className="field field--wide"><span>Título</span><input value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} /></label><label className="field field--wide"><span>Descrição</span><textarea value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} /></label></div><div className="dialog-actions"><button className="button button--secondary" onClick={onClose}>Cancelar</button><button className="button button--primary" disabled={busy || !form.title || !form.description} onClick={() => void onSubmit(form)}>Registrar</button></div></section></div>;
}
