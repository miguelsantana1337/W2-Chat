import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";

function one<T>(data: T | T[] | null) { return Array.isArray(data) ? data[0] ?? null : data; }

export class AutomationRepository {
  constructor(private readonly db: SupabaseClient) {}

  async betaStatus(workspaceId: string) {
    const { data, error } = await this.db.from("beta_pilot_workspaces").select("*").eq("workspace_id", workspaceId).maybeSingle();
    if (error) throw new AppError("Falha ao consultar beta", 500, "BETA_QUERY_ERROR", error);
    return data;
  }

  async channelByExternalId(workspaceId: string, externalAccountId: string) {
    const { data, error } = await this.db.from("channel_accounts").select("id,external_account_id,username,connection_status,permissions")
      .eq("workspace_id", workspaceId).eq("external_account_id", externalAccountId).maybeSingle();
    if (error) throw new AppError("Falha ao resolver canal", 500, "ROUTING_CHANNEL_ERROR", error);
    return data;
  }

  async channelCapabilities(workspaceId: string) {
    const { data, error } = await this.db.from("channel_accounts")
      .select("id,external_account_id,username,display_name,connection_status,permissions")
      .eq("workspace_id", workspaceId).order("created_at");
    if (error) throw new AppError("Falha ao consultar capacidades", 500, "CHANNEL_CAPABILITY_ERROR", error);
    return data ?? [];
  }

  async appReviewCapabilities() {
    const { data, error } = await this.db.from("app_review_capabilities")
      .select("capability_key,commercial_feature,review_status,live_test_status,evidence_reference,owner_user_id,next_review_at")
      .in("capability_key", ["instagram.comment_automation", "instagram.messaging_automation"]);
    if (error) throw new AppError("Falha ao consultar App Review", 500, "APP_REVIEW_CAPABILITY_ERROR", error);
    return data ?? [];
  }

  async listTriggers(workspaceId: string) {
    const { data, error } = await this.db.from("triggers")
      .select("*,trigger_versions!triggers_current_version_workspace_fk(id,version_number,type,config,priority,flow_version_id,content_hash,published_at),campaigns(id,name,status,starts_at,ends_at,current_version_id)")
      .eq("workspace_id", workspaceId).order("priority").order("id");
    if (error) throw new AppError("Falha ao listar triggers", 500, "TRIGGER_QUERY_ERROR", error);
    return data ?? [];
  }

  async updateTrigger(input: { workspaceId: string; triggerId: string; type?: string; config?: Record<string, unknown>; priority?: number; flowId?: string; channelAccountId?: string; campaignId?: string }) {
    const { data, error } = await this.db.from("triggers").update({
      ...(input.type !== undefined ? { type: input.type } : {}), ...(input.config !== undefined ? { config: input.config } : {}),
      ...(input.priority !== undefined ? { priority: input.priority } : {}), ...(input.flowId !== undefined ? { flow_id: input.flowId } : {}),
      ...(input.channelAccountId !== undefined ? { channel_account_id: input.channelAccountId } : {}),
      ...(input.campaignId !== undefined ? { campaign_id: input.campaignId } : {}),
      is_active: false, current_version_id: null,
    }).eq("workspace_id", input.workspaceId).eq("id", input.triggerId).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao atualizar trigger", 500, "TRIGGER_UPDATE_ERROR", error);
    if (!data) throw new AppError("Trigger não encontrado", 404, "TRIGGER_NOT_FOUND");
    return data;
  }

  async publishTrigger(workspaceId: string, triggerId: string, actorUserId: string) {
    const trigger = await this.db.from("triggers").select("flow_id").eq("workspace_id", workspaceId).eq("id", triggerId).maybeSingle();
    if (trigger.error || !trigger.data) throw new AppError("Trigger não encontrado", 404, "TRIGGER_NOT_FOUND", trigger.error);
    const flow = await this.db.from("flows").select("published_version_id").eq("workspace_id", workspaceId).eq("id", trigger.data.flow_id).maybeSingle();
    if (flow.error || !flow.data?.published_version_id) throw new AppError("Fluxo precisa estar publicado", 409, "TRIGGER_FLOW_UNPUBLISHED");
    await this.db.from("triggers").update({ published_flow_version_id: flow.data.published_version_id }).eq("workspace_id", workspaceId).eq("id", triggerId);
    const { data, error } = await this.db.rpc("publish_trigger_rule", { p_workspace_id: workspaceId, p_trigger_id: triggerId, p_actor_user_id: actorUserId });
    if (error) throw new AppError("Falha ao publicar regra", 500, "TRIGGER_PUBLISH_ERROR", error);
    return one(data);
  }

  async listCampaigns(workspaceId: string) {
    const { data, error } = await this.db.from("campaigns")
      .select("*,campaign_versions!campaigns_current_version_workspace_fk(id,version_number,reentry_policy,trigger_version_ids,content_hash,published_at)")
      .eq("workspace_id", workspaceId).or("system_key.is.null,system_key.neq.legacy_giveaway").order("created_at", { ascending: false });
    if (error) throw new AppError("Falha ao listar campanhas", 500, "CAMPAIGN_QUERY_ERROR", error);
    return data ?? [];
  }

  async activateCampaign(workspaceId: string, campaignId: string, actorUserId: string) {
    const { data, error } = await this.db.rpc("activate_campaign_version", { p_workspace_id: workspaceId, p_campaign_id: campaignId, p_actor_user_id: actorUserId });
    if (error) throw new AppError("Falha ao ativar campanha", 409, "CAMPAIGN_ACTIVATION_ERROR", error);
    return one(data);
  }

  async transitionCampaign(workspaceId: string, campaignId: string, target: string, actorUserId: string) {
    const { data, error } = await this.db.rpc("transition_campaign", {
      p_workspace_id: workspaceId, p_campaign_id: campaignId, p_target: target, p_actor_user_id: actorUserId,
    });
    if (error) throw new AppError("Transição de campanha inválida", 409, "CAMPAIGN_TRANSITION_INVALID", error);
    return one(data);
  }

  async activeRules(workspaceId: string, channelAccountId: string, eventType: string) {
    const types = eventType === "comment" ? ["comment_keyword"] : eventType === "message" ? ["dm_keyword", "dm_catch_all"] : ["postback"];
    const { data, error } = await this.db.from("triggers")
      .select("id,campaign_id,flow_id,channel_account_id,type,priority,current_version_id,trigger_versions!triggers_current_version_workspace_fk(id,version_number,type,config,priority,flow_version_id),campaigns(id,status,starts_at,ends_at,current_version_id)")
      .eq("workspace_id", workspaceId).eq("channel_account_id", channelAccountId).eq("is_active", true).in("type", types)
      .order("priority").order("id");
    if (error) throw new AppError("Falha ao carregar regras", 500, "ROUTING_RULE_QUERY_ERROR", error);
    const now = Date.now();
    return (data ?? []).filter((row) => {
      const campaign = row.campaigns as unknown as { status: string; starts_at: string | null; ends_at: string | null } | null;
      return !campaign || (["active", "scheduled"].includes(campaign.status)
        && (!campaign.starts_at || new Date(campaign.starts_at).getTime() <= now)
        && (!campaign.ends_at || new Date(campaign.ends_at).getTime() > now));
    });
  }

  async activeWaitingExecution(workspaceId: string, contactId: string, channelAccountId: string) {
    const { data, error } = await this.db.from("flow_executions").select("id,status,flow_version_id,campaign_id,trigger_id")
      .eq("workspace_id", workspaceId).eq("contact_id", contactId).eq("channel_account_id", channelAccountId)
      .eq("status", "waiting_input").order("last_transition_at", { ascending: false }).limit(1).maybeSingle();
    if (error) throw new AppError("Falha ao localizar execução", 500, "ROUTING_EXECUTION_QUERY_ERROR", error);
    return data;
  }

  async conversationPaused(workspaceId: string, contactId: string, channelAccountId: string) {
    const { data, error } = await this.db.from("conversations").select("id,automation_status")
      .eq("workspace_id", workspaceId).eq("contact_id", contactId).eq("channel_account_id", channelAccountId)
      .neq("status", "closed").limit(1).maybeSingle();
    if (error) throw new AppError("Falha ao consultar inbox", 500, "ROUTING_INBOX_QUERY_ERROR", error);
    return data?.automation_status === "paused_by_human";
  }

  async recordDecision(input: Record<string, unknown> & { workspace_id: string; source_event_id: string }) {
    const { data, error } = await this.db.from("trigger_routing_decisions").upsert(input, {
      onConflict: "workspace_id,source_event_id", ignoreDuplicates: true,
    }).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao registrar decisão", 500, "ROUTING_DECISION_ERROR", error);
    if (data) return data;
    const existing = await this.db.from("trigger_routing_decisions").select("*")
      .eq("workspace_id", input.workspace_id).eq("source_event_id", input.source_event_id).single();
    if (existing.error) throw new AppError("Falha ao carregar decisão", 500, "ROUTING_DECISION_ERROR", existing.error);
    return existing.data;
  }

  async executionDetail(workspaceId: string, executionId: string) {
    const execution = await this.db.from("flow_executions")
      .select("*,flow_versions(id,flow_id,version_number,content_hash),campaigns(id,name,status),triggers(id,type,current_version_id)")
      .eq("workspace_id", workspaceId).eq("id", executionId).maybeSingle();
    if (execution.error) throw new AppError("Falha ao carregar execução", 500, "EXECUTION_DETAIL_ERROR", execution.error);
    if (!execution.data) throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND");
    const [events, jobs, outbox, decision] = await Promise.all([
      this.db.from("execution_events").select("*").eq("workspace_id", workspaceId).eq("execution_id", executionId).order("sequence"),
      this.db.from("flow_execution_jobs").select("id,job_type,status,available_at,attempts,last_error").eq("workspace_id", workspaceId).eq("execution_id", executionId).order("created_at"),
      this.db.from("outbound_commands").select("id,status,attempts,available_at,last_error,flow_node_id,created_at").eq("workspace_id", workspaceId).eq("flow_execution_id", executionId).order("created_at"),
      this.db.from("trigger_routing_decisions").select("*").eq("workspace_id", workspaceId).eq("execution_id", executionId).maybeSingle(),
    ]);
    const failure = [events,jobs,outbox,decision].find((result) => result.error);
    if (failure?.error) throw new AppError("Falha ao montar detalhe", 500, "EXECUTION_DETAIL_ERROR", failure.error);
    return { execution: execution.data, events: events.data ?? [], jobs: jobs.data ?? [], outbox: outbox.data ?? [], routingDecision: decision.data };
  }

  async reportFeedback(input: { workspaceId: string; actorUserId: string; kind: string; severity: string; title: string; description: string; productVersion: string }) {
    const { data, error } = await this.db.from("beta_feedback_items").insert({
      workspace_id: input.workspaceId, kind: input.kind, severity: input.severity,
      title: input.title, description: input.description, product_version: input.productVersion,
      sprint: "Sprint 13", reported_by: input.actorUserId,
    }).select("*").single();
    if (error) throw new AppError("Falha ao registrar feedback", 500, "BETA_FEEDBACK_ERROR", error);
    return data;
  }
}
