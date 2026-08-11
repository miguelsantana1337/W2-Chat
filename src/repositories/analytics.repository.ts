import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";

export interface AnalyticsFilters {
  from: string; to: string; campaignId?: string; flowId?: string; flowVersionId?: string;
}

export class AnalyticsRepository {
  constructor(private readonly db: SupabaseClient) {}

  async metricDefinitions() {
    const { data, error } = await this.db.from("analytics_metric_definitions").select("*").order("metric_key").order("version", { ascending: false });
    if (error) throw new AppError("Falha ao carregar dicionário analítico", 500, "ANALYTICS_DEFINITION_ERROR", error);
    return data ?? [];
  }

  async funnel(workspaceId: string, filters: AnalyticsFilters) {
    let query = this.db.from("analytics_daily_metrics").select("*").eq("workspace_id", workspaceId)
      .gte("bucket_date", filters.from).lte("bucket_date", filters.to).order("bucket_date");
    if (filters.campaignId) query = query.eq("campaign_id", filters.campaignId);
    if (filters.flowId) query = query.eq("flow_id", filters.flowId);
    if (filters.flowVersionId) query = query.eq("flow_version_id", filters.flowVersionId);
    const [metrics, reconciliation] = await Promise.all([
      query,
      this.db.from("analytics_reconciliation_runs").select("*").eq("workspace_id", workspaceId)
        .lte("range_from", filters.to).gte("range_to", filters.from).order("completed_at", { ascending: false }).limit(1).maybeSingle(),
    ]);
    if (metrics.error || reconciliation.error) throw new AppError("Falha ao carregar analytics", 500, "ANALYTICS_QUERY_ERROR", metrics.error ?? reconciliation.error);
    return { rows: metrics.data ?? [], reconciliation: reconciliation.data };
  }

  async usage(workspaceId: string, from: string, to: string) {
    const { data, error } = await this.db.rpc("summarize_workspace_usage", {
      p_workspace_id: workspaceId, p_from: from, p_to: to,
    });
    if (error) throw new AppError("Falha ao carregar uso", 500, "USAGE_QUERY_ERROR", error);
    return data ?? [];
  }

  async alerts(workspaceId: string) {
    const { data, error } = await this.db.from("operational_alerts")
      .select("*,operational_alert_rules!inner(title,owner_role,runbook_path,window_seconds)")
      .eq("workspace_id", workspaceId).order("last_seen_at", { ascending: false }).limit(100);
    if (error) throw new AppError("Falha ao carregar alertas", 500, "ALERT_QUERY_ERROR", error);
    return data ?? [];
  }

  async requestRefresh(input: { workspaceId: string; actorUserId: string; from: string; to: string; reason: string; requestKey: string }) {
    const { data, error } = await this.db.from("analytics_refresh_jobs").upsert({
      workspace_id: input.workspaceId, window_key: `manual:${input.requestKey}`,
      range_from: input.from, range_to: input.to,
    }, { onConflict: "workspace_id,window_key", ignoreDuplicates: true }).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao agendar reconstrução", 500, "ANALYTICS_REFRESH_ERROR", error);
    const audit = await this.db.from("audit_logs").insert({ workspace_id: input.workspaceId, actor_user_id: input.actorUserId,
      action: "analytics.refresh.requested", resource_kind: "analytics_refresh_job", resource_id: data?.id ?? input.requestKey,
      reason: input.reason, metadata: { from: input.from, to: input.to, requestKey: input.requestKey } });
    if (audit.error) throw new AppError("Falha ao auditar reconstrução", 500, "ANALYTICS_AUDIT_ERROR", audit.error);
    return data;
  }

  async transitionAlert(input: { workspaceId: string; alertId: string; actorUserId: string; action: "acknowledge" | "resolve"; reason: string }) {
    const now = new Date().toISOString();
    const update = input.action === "acknowledge"
      ? { status: "acknowledged", acknowledged_by: input.actorUserId, acknowledged_at: now }
      : { status: "resolved", resolution_reason: input.reason, resolved_at: now };
    const { data, error } = await this.db.from("operational_alerts").update(update)
      .eq("workspace_id", input.workspaceId).eq("id", input.alertId).neq("status", "resolved").select("*").maybeSingle();
    if (error) throw new AppError("Falha ao atualizar alerta", 500, "ALERT_UPDATE_ERROR", error);
    if (!data) throw new AppError("Alerta não encontrado ou já resolvido", 409, "ALERT_NOT_ACTIONABLE");
    const audit = await this.db.from("audit_logs").insert({ workspace_id: input.workspaceId, actor_user_id: input.actorUserId,
      action: `alert.${input.action}`, resource_kind: "operational_alert", resource_id: input.alertId,
      reason: input.reason, metadata: { previousStatus: input.action === "acknowledge" ? "open" : "open_or_acknowledged", nextStatus: update.status } });
    if (audit.error) throw new AppError("Falha ao auditar alerta", 500, "ALERT_AUDIT_ERROR", audit.error);
    return data;
  }

  database() { return this.db; }
}
