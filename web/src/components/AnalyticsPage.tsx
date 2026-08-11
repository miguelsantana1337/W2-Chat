import { Activity, AlertTriangle, BarChart3, BookOpen, CheckCircle2, Clock3, DatabaseZap, RefreshCw, ShieldAlert, TrendingUp } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { api } from "../api";
import type { AnalyticsDashboard, OperationalAlert, UsageSummary, WorkspaceRole } from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";

interface Props { role: WorkspaceRole; notify: (message: string, tone?: "success" | "error") => void; onUnauthorized: () => void; }

const today = () => new Date().toISOString().slice(0, 10);
const monthAgo = () => new Date(Date.now() - 29 * 86_400_000).toISOString().slice(0, 10);
const labels: Record<string, string> = { campaign_enrollments: "Inscrições", executions_started: "Iniciadas", executions_completed: "Concluídas",
  executions_failed: "Falhas", executions_cancelled: "Canceladas", executions_abandoned: "Abandono", messages_accepted: "Mensagens aceitas", messages_failed: "Mensagens falhas" };

export function AnalyticsPage({ role, notify, onUnauthorized }: Props) {
  const [filters, setFilters] = useState({ from: monthAgo(), to: today(), campaignId: "", flowId: "", flowVersionId: "" });
  const [dashboard, setDashboard] = useState<AnalyticsDashboard | null>(null);
  const [usage, setUsage] = useState<UsageSummary[]>([]);
  const [alerts, setAlerts] = useState<OperationalAlert[]>([]);
  const [loading, setLoading] = useState(true);
  const canUseOperations = ["owner", "admin", "operator"].includes(role);
  const canViewUsage = ["owner", "admin"].includes(role);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [funnel, usageResult, alertResult] = await Promise.all([
        api.analyticsFunnel({ ...filters, campaignId: filters.campaignId || undefined, flowId: filters.flowId || undefined, flowVersionId: filters.flowVersionId || undefined }),
        canViewUsage ? api.analyticsUsage(filters.from, filters.to) : Promise.resolve([]),
        canUseOperations ? api.operationalAlerts() : Promise.resolve([]),
      ]);
      setDashboard(funnel); setUsage(usageResult); setAlerts(alertResult);
    } catch (error) {
      if ((error as { status?: number }).status === 401) onUnauthorized();
      else notify(error instanceof Error ? error.message : "Falha ao carregar analytics.", "error");
    } finally { setLoading(false); }
  }, [canUseOperations, canViewUsage, filters, notify, onUnauthorized]);
  useEffect(() => { void load(); }, [load]);

  const completion = useMemo(() => {
    const started = dashboard?.metrics.find((item) => item.key === "executions_started")?.value;
    const completed = dashboard?.metrics.find((item) => item.key === "executions_completed")?.value;
    return started && completed !== null && completed !== undefined ? Math.round((completed / started) * 1000) / 10 : null;
  }, [dashboard]);

  async function act(alert: OperationalAlert, action: "acknowledge" | "resolve") {
    const reason = window.prompt(action === "acknowledge" ? "Motivo do reconhecimento (mínimo 10 caracteres)" : "Como o alerta foi resolvido? (mínimo 10 caracteres)");
    if (!reason || reason.trim().length < 10) return;
    try { await api.transitionOperationalAlert(alert.id, action, reason.trim()); await load(); notify("Alerta atualizado com auditoria.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao atualizar alerta.", "error"); }
  }

  if (loading && !dashboard) return <PageLoader />;
  return <section className="page analytics-page">
    <header className="page-header"><div><span className="eyebrow">Sprint 14 · evento confiável</span><h1>Analytics e saúde</h1><p>Funil versionado, reconciliação, uso justo e alertas acionáveis.</p></div><button className="button button--secondary" onClick={() => void load()}><RefreshCw size={15} />Atualizar</button></header>
    <div className="analytics-filters"><label><span>De</span><input type="date" value={filters.from} onChange={(event) => setFilters((current) => ({ ...current, from: event.target.value }))} /></label><label><span>Até</span><input type="date" value={filters.to} onChange={(event) => setFilters((current) => ({ ...current, to: event.target.value }))} /></label><label><span>Campanha (UUID)</span><input value={filters.campaignId} onChange={(event) => setFilters((current) => ({ ...current, campaignId: event.target.value }))} placeholder="Todas" /></label><label><span>Fluxo (UUID)</span><input value={filters.flowId} onChange={(event) => setFilters((current) => ({ ...current, flowId: event.target.value }))} placeholder="Todos" /></label><label><span>Versão (UUID)</span><input value={filters.flowVersionId} onChange={(event) => setFilters((current) => ({ ...current, flowVersionId: event.target.value }))} placeholder="Todas" /></label></div>
    {dashboard?.suppressed ? <div className="analytics-suppressed"><ShieldAlert size={18} /><span><strong>Segmento protegido</strong><small>Menos de {dashboard.suppressionThreshold} execuções; totais detalhados não são expostos.</small></span></div> : null}
    {dashboard?.mixedVersions.length ? <div className="analytics-warning"><AlertTriangle size={17} />O filtro contém mais de uma versão. Compare por versão para evitar mistura silenciosa.</div> : null}
    <div className="analytics-metrics">{dashboard?.metrics.map((metric) => <article key={metric.key}><BarChart3 size={16} /><strong>{metric.value ?? "—"}</strong><span>{metric.definition?.label ?? labels[metric.key] ?? metric.key}</span><small title={metric.definition?.dedupe_rule}>{metric.definition?.description}</small></article>)}<article className="analytics-metric--accent"><TrendingUp size={16} /><strong>{completion === null ? "—" : `${completion}%`}</strong><span>Conclusão</span><small>Concluídas ÷ iniciadas no filtro atual.</small></article></div>
    <div className="analytics-meta"><span><Clock3 size={13} />Timezone: {dashboard?.timezone ?? "aguardando agregado"}</span><span><RefreshCw size={13} />Atualizado: {dashboard?.updatedAt ? formatDate(dashboard.updatedAt, true) : "rebuild pendente"}</span><span className={dashboard?.reconciliation?.divergent ? "danger" : "ok"}><DatabaseZap size={13} />Reconciliação: {dashboard?.reconciliation ? dashboard.reconciliation.divergent ? "divergente" : "íntegra" : "pendente"}</span></div>
    {canViewUsage ? <section className="settings-section"><header className="section-heading"><div><Activity size={18} /><span><strong>Uso operacional</strong><small>Unidades lógicas deduplicadas; estimativas dependem de pesos aprovados.</small></span></div></header><div className="usage-grid">{usage.map((meter) => <article key={meter.meter_key}><span>{meter.label}</span><strong>{Number(meter.quantity).toLocaleString("pt-BR")}</strong><small>{meter.unit} · medidor v{meter.meter_version}{Number(meter.estimated_cost_micros) > 0 ? ` · custo interno ${(Number(meter.estimated_cost_micros) / 1_000_000).toFixed(4)}` : " · peso de custo não calibrado"}</small></article>)}</div></section> : null}
    {canUseOperations ? <section className="settings-section"><header className="section-heading"><div><ShieldAlert size={18} /><span><strong>Alertas operacionais</strong><small>Estado derivado de checks e métricas, nunca badge manual.</small></span></div></header>{alerts.length === 0 ? <EmptyState title="Nenhum alerta" copy="Lag, dead letters, tokens e anomalias aparecerão aqui." /> : <div className="alert-list">{alerts.map((alert) => <article key={alert.id} className={`alert-item alert-item--${alert.severity}`}><AlertTriangle size={17} /><div><strong>{alert.operational_alert_rules.title}</strong><small>{alert.status} · {alert.occurrence_count} ocorrência(s) · {formatDate(alert.last_seen_at, true)}</small><p>Observado {alert.observed_value} · limiar {alert.threshold_value}</p></div><a className="button button--secondary" href={`/analytics/runbooks/${alert.rule_key}`} target="_blank" rel="noreferrer"><BookOpen size={13} />Runbook</a>{alert.status === "open" ? <button className="button button--secondary" onClick={() => void act(alert, "acknowledge")}>Reconhecer</button> : null}{alert.status !== "resolved" ? <button className="button button--secondary" onClick={() => void act(alert, "resolve")}><CheckCircle2 size={13} />Resolver</button> : null}</article>)}</div>}</section> : null}
  </section>;
}
