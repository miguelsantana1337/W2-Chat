import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";

export type PlatformRole = "super_admin" | "support" | "viewer";

export interface PlatformIdentity {
  userId: string;
  role: PlatformRole;
}

export class PlatformRepository {
  constructor(private readonly db: SupabaseClient) {}

  async findIdentity(userId: string): Promise<PlatformIdentity | null> {
    const { data, error } = await this.db
      .from("platform_admin_users")
      .select("user_id,role,status")
      .eq("user_id", userId)
      .eq("status", "active")
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao validar acesso W2", 500, "PLATFORM_ACCESS_ERROR", error);
    }
    return data ? { userId: data.user_id, role: data.role as PlatformRole } : null;
  }

  async listWorkspaces() {
    const { data, error } = await this.db
      .from("workspaces")
      .select("id,slug,name,status,created_at")
      .neq("status", "deleted")
      .order("created_at", { ascending: false });
    if (error) {
      throw new AppError("Falha ao listar workspaces", 500, "PLATFORM_QUERY_ERROR", error);
    }

    return Promise.all((data ?? []).map(async (workspace) => {
      const [members, leads, deadLetters, degradedConnections, openAlerts, deliveryFailures, notificationFailures, retries, oldestQueuedAt] = await Promise.all([
        this.count("workspace_memberships", workspace.id, ["active"], "status"),
        this.count("leads", workspace.id),
        this.count("webhook_event_jobs", workspace.id, ["dead_letter"], "status"),
        this.count("channel_accounts", workspace.id, ["degraded","expired","revoked","error"], "connection_status"),
        this.count("operational_alerts", workspace.id, ["open","acknowledged"], "status"),
        this.count("outbound_commands", workspace.id, ["failed","dead_letter","unknown_delivery"], "status"),
        this.count("transactional_notification_outbox", workspace.id, ["failed","dead_letter","bounced"], "status"),
        this.countGreaterThan("outbound_commands", workspace.id, "attempts", 1),
        this.oldestQueuedAt(workspace.id),
      ]);
      const [beta, usage] = await Promise.all([
        this.db.from("beta_pilot_workspaces").select("status,operational_owner_user_id,enabled_at,revoked_at")
          .eq("workspace_id", workspace.id).maybeSingle(),
        this.db.rpc("summarize_workspace_usage", { p_workspace_id: workspace.id,
          p_from: new Date(Date.now() - 30 * 86_400_000).toISOString(), p_to: new Date().toISOString() }),
      ]);
      if (usage.error) throw new AppError("Falha ao calcular uso do workspace", 500, "PLATFORM_USAGE_ERROR", usage.error);
      const lagSeconds = oldestQueuedAt ? Math.max(0, Math.round((Date.now() - new Date(oldestQueuedAt).getTime()) / 1_000)) : 0;
      const meteredUnits = (usage.data ?? []).filter((item: { meter_key: string }) => item.meter_key !== "stored_bytes")
        .reduce((total: number, item: { quantity: number | string }) => total + Number(item.quantity), 0);
      const estimatedCostMicros = (usage.data ?? []).reduce((total: number, item: { estimated_cost_micros: number | string }) => total + Number(item.estimated_cost_micros), 0);
      return { ...workspace, health: { members, leads, deadLetters, degradedConnections, openAlerts, deliveryFailures, notificationFailures, retries, lagSeconds,
        meteredUnits, estimatedCostMicros }, beta: beta.data ?? null };
    }));
  }

  async grantSupportAccess(input: {
    actorUserId: string;
    workspaceId: string;
    reason: string;
    expiresAt: string;
    requestId?: string;
  }) {
    const { data, error } = await this.db.rpc("grant_platform_support_access", {
      p_actor_user_id: input.actorUserId,
      p_workspace_id: input.workspaceId,
      p_reason: input.reason,
      p_expires_at: input.expiresAt,
      p_request_id: input.requestId ?? null,
    });
    if (error) {
      const details = `${error.message} ${error.details ?? ""}`;
      if (details.includes("PLATFORM_ACCESS_FORBIDDEN")) {
        throw new AppError("Seu papel W2 não permite acesso de suporte.", 403, "PLATFORM_FORBIDDEN");
      }
      throw new AppError("Falha ao autorizar suporte", 500, "SUPPORT_ACCESS_ERROR", error);
    }
    return Array.isArray(data) ? data[0] : data;
  }

  async getWorkspaceDiagnostics(input: {
    actorUserId: string;
    workspaceId: string;
    grantId: string;
    requestId?: string;
  }) {
    const { data: grant, error: grantError } = await this.db
      .from("support_access_grants")
      .select("id,reason,expires_at")
      .eq("id", input.grantId)
      .eq("workspace_id", input.workspaceId)
      .eq("platform_user_id", input.actorUserId)
      .is("revoked_at", null)
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (grantError) {
      throw new AppError("Falha ao validar acesso de suporte", 500, "SUPPORT_ACCESS_ERROR", grantError);
    }
    if (!grant) {
      throw new AppError("Concessão de suporte ausente ou expirada.", 403, "SUPPORT_ACCESS_REQUIRED");
    }

    const { data: workspace, error } = await this.db
      .from("workspaces")
      .select("id,slug,name,status,timezone,locale,created_at")
      .eq("id", input.workspaceId)
      .maybeSingle();
    if (error || !workspace) {
      throw new AppError("Workspace não encontrado", 404, "WORKSPACE_NOT_FOUND", error);
    }

    const [leads, webhookQueued, outboxQueued, mediaQueued] = await Promise.all([
      this.count("leads", input.workspaceId),
      this.count("webhook_event_jobs", input.workspaceId, ["pending", "processing", "failed"], "status"),
      this.count("outbound_commands", input.workspaceId, ["pending", "processing", "failed"], "status"),
      this.count("media_capture_jobs", input.workspaceId, ["pending", "processing", "failed"], "status"),
    ]);

    const { error: auditError } = await this.db.from("audit_logs").insert({
      workspace_id: input.workspaceId,
      actor_user_id: input.actorUserId,
      actor_type: "platform_admin",
      action: "support_access.detail_viewed",
      resource_kind: "workspace",
      resource_id: input.workspaceId,
      request_id: input.requestId ?? null,
      reason: grant.reason,
      metadata: { grant_id: grant.id },
    });
    if (auditError) {
      throw new AppError("Falha ao auditar acesso de suporte", 500, "SUPPORT_AUDIT_ERROR", auditError);
    }

    return {
      workspace,
      aggregate: { leads, webhookQueued, outboxQueued, mediaQueued },
      grantExpiresAt: grant.expires_at,
    };
  }

  async configureBeta(input: {
    actorUserId: string; workspaceId: string; status: "enabled" | "revoked" | "graduated";
    operationalOwnerUserId: string; allowedData: string[]; supportChannel: string;
    onboardingChecklist: Record<string, boolean>;
  }) {
    const owner = await this.db.from("workspace_memberships").select("user_id").eq("workspace_id", input.workspaceId)
      .eq("user_id", input.operationalOwnerUserId).eq("status", "active").maybeSingle();
    if (owner.error || !owner.data) throw new AppError("Owner operacional precisa ser membro ativo.", 400, "BETA_OWNER_INVALID", owner.error);
    const now = new Date().toISOString();
    const { data, error } = await this.db.from("beta_pilot_workspaces").upsert({
      workspace_id: input.workspaceId, status: input.status,
      operational_owner_user_id: input.operationalOwnerUserId, allowed_data: input.allowedData,
      support_channel: input.supportChannel, onboarding_checklist: input.onboardingChecklist,
      enabled_by: input.actorUserId,
      ...(input.status === "enabled" ? { enabled_at: now, revoked_at: null } : {}),
      ...(input.status === "revoked" ? { revoked_at: now } : {}),
    }, { onConflict: "workspace_id" }).select("*").single();
    if (error) throw new AppError("Falha ao configurar beta", 500, "BETA_CONFIG_ERROR", error);
    const audit = await this.db.from("audit_logs").insert({ workspace_id: input.workspaceId, actor_user_id: input.actorUserId,
      actor_type: "platform_admin", action: `beta.${input.status}`, resource_kind: "workspace",
      resource_id: input.workspaceId, metadata: { allowedData: input.allowedData, checklist: input.onboardingChecklist } });
    if (audit.error) throw new AppError("Falha ao auditar configuração do beta", 500, "BETA_AUDIT_ERROR", audit.error);
    return data;
  }

  async findExecutionByCorrelation(input: { actorUserId: string; workspaceId: string; grantId: string; executionId: string }) {
    const grant = await this.db.from("support_access_grants").select("id").eq("id", input.grantId)
      .eq("workspace_id", input.workspaceId).eq("platform_user_id", input.actorUserId)
      .is("revoked_at", null).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (grant.error || !grant.data) throw new AppError("Concessão de suporte ausente ou expirada.", 403, "SUPPORT_ACCESS_REQUIRED", grant.error);
    const execution = await this.db.from("flow_executions")
      .select("id,status,flow_version_id,campaign_id,trigger_id,current_node_id,wait_reason,wake_at,failure_code,completion_reason,started_at,last_transition_at,completed_at,is_test")
      .eq("workspace_id", input.workspaceId).eq("id", input.executionId).maybeSingle();
    if (execution.error || !execution.data) throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND", execution.error);
    const events = await this.db.from("execution_events").select("sequence,event_type,node_id,output_summary,error_code,attempt,occurred_at")
      .eq("workspace_id", input.workspaceId).eq("execution_id", input.executionId).order("sequence");
    if (events.error) throw new AppError("Falha ao carregar execução", 500, "EXECUTION_DETAIL_ERROR", events.error);
    const audit = await this.db.from("audit_logs").insert({ workspace_id: input.workspaceId, actor_user_id: input.actorUserId,
      actor_type: "platform_admin", action: "support.execution.viewed", resource_kind: "flow_execution",
      resource_id: input.executionId, metadata: { grantId: input.grantId } });
    if (audit.error) throw new AppError("Falha ao auditar acesso à execução", 500, "SUPPORT_AUDIT_ERROR", audit.error);
    return { execution: execution.data, events: events.data ?? [] };
  }

  async configureBillingPlan(input: { actorUserId:string; planKey:string; name:string; description:string; trialDays:number; graceDays:number;
    provider:string; environment:"sandbox"|"production"; externalPriceId:string; currency:string; amountMinor:number; interval:"month"|"year";
    entitlements:Array<{featureKey:string;meterKey?:string;meterVersion?:number;allowance?:number|null;enforcement:"warn"|"degrade"|"block";explanation:string}> }) {
    const {data,error}=await this.db.rpc("configure_billing_plan",{p_actor_user_id:input.actorUserId,p_plan_key:input.planKey,p_name:input.name,
      p_description:input.description,p_trial_days:input.trialDays,p_grace_days:input.graceDays,p_provider:input.provider,p_environment:input.environment,
      p_external_price_id:input.externalPriceId,p_currency:input.currency,p_amount_minor:input.amountMinor,p_interval:input.interval,p_entitlements:input.entitlements});
    if(error)throw new AppError("Falha ao configurar catálogo de billing",500,"BILLING_CATALOG_CONFIG_ERROR",error);return data;
  }

  async configureStatusIncident(input: { actorUserId: string; incidentKey: string; title: string; publicSummary: string;
    status: "investigating" | "identified" | "monitoring" | "resolved"; severity: "minor" | "major" | "critical"; startedAt: string }) {
    const { data, error } = await this.db.from("public_status_incidents").upsert({
      incident_key: input.incidentKey, title: input.title, public_summary: input.publicSummary,
      status: input.status, severity: input.severity, started_at: input.startedAt,
      resolved_at: input.status === "resolved" ? new Date().toISOString() : null,
    }, { onConflict: "incident_key" }).select("*").single();
    if (error) throw new AppError("Falha ao atualizar status público", 500, "STATUS_INCIDENT_ERROR", error);
    const audit = await this.db.from("audit_logs").insert({ actor_user_id: input.actorUserId,
      actor_type: "platform_admin", action: `status_incident.${input.status}`, resource_kind: "public_status_incident",
      resource_id: data.id, metadata: { incidentKey: input.incidentKey, severity: input.severity } });
    if (audit.error) throw new AppError("Falha ao auditar incidente público", 500, "STATUS_INCIDENT_AUDIT_ERROR", audit.error);
    return data;
  }

  private async count(
    table: string,
    workspaceId: string,
    statuses?: string[],
    statusColumn?: string,
  ) {
    let query = this.db
      .from(table)
      .select("*", { count: "exact", head: true })
      .eq("workspace_id", workspaceId);
    if (statuses && statusColumn) query = query.in(statusColumn, statuses);
    const { count, error } = await query;
    if (error) {
      throw new AppError("Falha ao calcular saúde do workspace", 500, "PLATFORM_HEALTH_ERROR", error);
    }
    return count ?? 0;
  }

  private async countGreaterThan(table: string, workspaceId: string, column: string, value: number) {
    const { count, error } = await this.db.from(table).select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId).gt(column, value);
    if (error) throw new AppError("Falha ao calcular retries", 500, "PLATFORM_HEALTH_ERROR", error);
    return count ?? 0;
  }

  private async oldestQueuedAt(workspaceId: string) {
    const { data, error } = await this.db.from("webhook_event_jobs").select("created_at")
      .eq("workspace_id", workspaceId).in("status", ["pending","processing","failed"])
      .order("created_at").limit(1).maybeSingle();
    if (error) throw new AppError("Falha ao calcular lag", 500, "PLATFORM_HEALTH_ERROR", error);
    return data?.created_at as string | undefined;
  }
}
