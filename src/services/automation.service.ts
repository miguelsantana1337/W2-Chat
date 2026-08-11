import { featureFlags } from "../config/runtime-feature-flags.js";
import { evaluateCommentTrigger, keywordTriggerConfigSchema, matchKeyword, previewKeywordTrigger } from "../automation/trigger-matcher.js";
import { AppError } from "../lib/app-error.js";
import type { AutomationRepository } from "../repositories/automation.repository.js";
import type { GenericDomainRepository } from "../repositories/generic-domain.repository.js";
import type { WebhookEventRecord } from "../types/domain.js";
import type { MetaCommentValue, MetaMessagingEvent } from "../types/meta.js";
import type { FlowEngineService } from "./flow-engine.service.js";
import type { GenericDomainService } from "./generic-domain.service.js";

interface StoredCommentPayload { accountId?: string; value?: MetaCommentValue; }
interface StoredMessagePayload { accountId?: string; messaging?: MetaMessagingEvent; }

const APP_REVIEW_CAPABILITIES = {
  comment_keyword: "instagram.comment_automation",
  dm_keyword: "instagram.messaging_automation",
  dm_catch_all: "instagram.messaging_automation",
  postback: "instagram.messaging_automation",
} as const;

type TriggerType = keyof typeof APP_REVIEW_CAPABILITIES;

function versionOf(row: Record<string, unknown>) {
  const value = row.trigger_versions;
  return (Array.isArray(value) ? value[0] : value) as { id: string; version_number: number; type: string; config: Record<string, unknown>; priority: number; flow_version_id: string } | null;
}

export class AutomationService {
  constructor(
    private readonly repository: AutomationRepository,
    private readonly domain: GenericDomainService,
    private readonly domainRepository: GenericDomainRepository,
    private readonly engine: FlowEngineService,
  ) {}

  async assertBeta(workspaceId: string) {
    if (!featureFlags.isEnabled("betaProgram", workspaceId)) throw new AppError("Beta não habilitado pela feature flag.", 403, "BETA_FEATURE_DISABLED");
    const beta = await this.repository.betaStatus(workspaceId);
    if (beta?.status !== "enabled") throw new AppError("Workspace não está ativo no beta controlado.", 403, "BETA_WORKSPACE_DISABLED");
    return beta;
  }

  async overview(workspaceId: string) {
    await this.assertBeta(workspaceId);
    const [campaigns, triggers] = await Promise.all([this.repository.listCampaigns(workspaceId), this.repository.listTriggers(workspaceId)]);
    return { campaigns, triggers, beta: await this.repository.betaStatus(workspaceId) };
  }

  private capabilityKeyForTrigger(type: string) {
    return APP_REVIEW_CAPABILITIES[type as TriggerType];
  }

  private capabilityKeyForEvent(eventType: string) {
    return eventType === "comment" ? APP_REVIEW_CAPABILITIES.comment_keyword
      : ["message", "postback"].includes(eventType) ? APP_REVIEW_CAPABILITIES.dm_keyword : undefined;
  }

  private async approvedAppReviewCapabilities() {
    const rows = await this.repository.appReviewCapabilities();
    return new Map(rows.map((row) => [row.capability_key, {
      approved: row.review_status === "approved" && row.live_test_status === "passed" && Boolean(row.evidence_reference)
        && Boolean(row.owner_user_id) && Boolean(row.next_review_at) && new Date(row.next_review_at).getTime() > Date.now(),
      reviewStatus: row.review_status,
      liveTestStatus: row.live_test_status,
      evidenceReference: row.evidence_reference,
    }]));
  }

  private async assertCommercialCapability(workspaceId: string, triggerType: string) {
    if (!featureFlags.isEnabled("gaRollout", workspaceId)) return;
    const capabilityKey = this.capabilityKeyForTrigger(triggerType);
    const capability = capabilityKey ? (await this.approvedAppReviewCapabilities()).get(capabilityKey) : undefined;
    if (!capability?.approved) throw new AppError(
      "Capability ainda não aprovada para uso comercial.", 403, "APP_REVIEW_CAPABILITY_BLOCKED", { capabilityKey }, true,
    );
  }

  validateTrigger(type: string, config: Record<string, unknown>) {
    if (["comment_keyword", "dm_keyword"].includes(type)) return keywordTriggerConfigSchema.parse(config);
    if (type === "dm_catch_all") return zCatchAll(config);
    if (type === "postback") return zPostback(config);
    throw new AppError("Tipo de trigger não suportado pela conexão.", 400, "TRIGGER_TYPE_UNSUPPORTED");
  }

  previewTrigger(type: string, config: Record<string, unknown>, examples: string[]) {
    const parsed = this.validateTrigger(type, config);
    if (type === "comment_keyword" || type === "dm_keyword") return previewKeywordTrigger(parsed as ReturnType<typeof keywordTriggerConfigSchema.parse>, examples);
    return examples.map((example) => ({ example, matched: type === "dm_catch_all" || example === (parsed as { payload: string }).payload }));
  }

  async listTriggers(workspaceId: string) { await this.assertBeta(workspaceId); return this.repository.listTriggers(workspaceId); }

  async createTrigger(input: Parameters<GenericDomainRepository["createTrigger"]>[0]) {
    await this.assertBeta(input.workspaceId); this.validateTrigger(input.type, input.config);
    await this.assertCommercialCapability(input.workspaceId, input.type);
    return this.domainRepository.createTrigger({ ...input, isActive: false });
  }

  async updateTrigger(input: Parameters<AutomationRepository["updateTrigger"]>[0]) {
    await this.assertBeta(input.workspaceId);
    const current = (await this.repository.listTriggers(input.workspaceId)).find((trigger) => trigger.id === input.triggerId);
    if (!current) throw new AppError("Trigger não encontrado", 404, "TRIGGER_NOT_FOUND");
    this.validateTrigger(input.type ?? current.type, input.config ?? current.config as Record<string, unknown>);
    await this.assertCommercialCapability(input.workspaceId, input.type ?? current.type);
    return this.repository.updateTrigger(input);
  }

  async publishTrigger(workspaceId: string, triggerId: string, actorUserId: string) {
    await this.assertBeta(workspaceId);
    const triggers = await this.repository.listTriggers(workspaceId);
    const current = triggers.find((trigger) => trigger.id === triggerId);
    if (!current) throw new AppError("Trigger não encontrado", 404, "TRIGGER_NOT_FOUND");
    this.validateTrigger(current.type, current.config as Record<string, unknown>);
    await this.assertCommercialCapability(workspaceId, current.type);
    const routingFamily = (type: string) => ["dm_keyword", "dm_catch_all"].includes(type) ? "direct_message" : type;
    const conflicts = triggers.filter((trigger) => trigger.id !== triggerId && trigger.is_active
      && trigger.channel_account_id === current.channel_account_id
      && routingFamily(trigger.type) === routingFamily(current.type) && trigger.priority === current.priority);
    if (conflicts.length > 0) throw new AppError("Há regra ativa com a mesma prioridade e escopo.", 409, "TRIGGER_PRIORITY_CONFLICT", { conflicts: conflicts.map((item) => item.id) }, true);
    return this.repository.publishTrigger(workspaceId, triggerId, actorUserId);
  }

  async campaigns(workspaceId: string) { await this.assertBeta(workspaceId); return this.repository.listCampaigns(workspaceId); }
  async createCampaign(input: Parameters<GenericDomainRepository["createCampaign"]>[0]) { await this.assertBeta(input.workspaceId); return this.domain.createCampaign(input); }
  async activateCampaign(workspaceId: string, campaignId: string, actorUserId: string) { await this.assertBeta(workspaceId); return this.repository.activateCampaign(workspaceId, campaignId, actorUserId); }
  async transitionCampaign(workspaceId: string, campaignId: string, target: string, actorUserId: string) { await this.assertBeta(workspaceId); return this.repository.transitionCampaign(workspaceId, campaignId, target, actorUserId); }
  async executionDetail(workspaceId: string, executionId: string) { await this.assertBeta(workspaceId); return this.repository.executionDetail(workspaceId, executionId); }

  async capabilities(workspaceId: string) {
    await this.assertBeta(workspaceId);
    const gaEnforced = featureFlags.isEnabled("gaRollout", workspaceId);
    const [accounts, appReview] = await Promise.all([
      this.repository.channelCapabilities(workspaceId),
      this.approvedAppReviewCapabilities(),
    ]);
    const commentReview = appReview.get(APP_REVIEW_CAPABILITIES.comment_keyword);
    const messagingReview = appReview.get(APP_REVIEW_CAPABILITIES.dm_keyword);
    return accounts.map((account) => ({ ...account, capabilities: {
      commentKeyword: account.permissions.includes("instagram_manage_comments") && (!gaEnforced || Boolean(commentReview?.approved)),
      directKeyword: account.permissions.includes("instagram_manage_messages") && (!gaEnforced || Boolean(messagingReview?.approved)),
      postback: account.permissions.includes("instagram_manage_messages") && (!gaEnforced || Boolean(messagingReview?.approved)),
    }, rolloutMode: gaEnforced ? "ga" : "beta", appReview: {
      commentAutomation: commentReview ?? { approved: false, reviewStatus: "not_submitted", liveTestStatus: "not_run", evidenceReference: null },
      messagingAutomation: messagingReview ?? { approved: false, reviewStatus: "not_submitted", liveTestStatus: "not_run", evidenceReference: null },
    } }));
  }

  async reportFeedback(input: Parameters<AutomationRepository["reportFeedback"]>[0]) {
    await this.assertBeta(input.workspaceId);
    return this.repository.reportFeedback(input);
  }

  async tryRoute(event: WebhookEventRecord) {
    if (!["comment", "message", "postback"].includes(event.event_type)
      || !featureFlags.isEnabled("betaProgram", event.workspace_id)) return false;
    const beta = await this.repository.betaStatus(event.workspace_id);
    if (beta?.status !== "enabled") return false;
    if (featureFlags.isEnabled("gaRollout", event.workspace_id)) {
      const capabilityKey = this.capabilityKeyForEvent(event.event_type);
      const capability = capabilityKey ? (await this.approvedAppReviewCapabilities()).get(capabilityKey) : undefined;
      if (!capability?.approved) {
        await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
          decision: "blocked", reason: "app_review_capability_missing", metadata: { eventType: event.event_type, capabilityKey } });
        return true;
      }
    }
    const externalAccountId = event.ig_account_id;
    if (!externalAccountId) return true;
    const channel = await this.repository.channelByExternalId(event.workspace_id, externalAccountId);
    if (!channel || channel.connection_status !== "active") {
      await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
        decision: "blocked", reason: "channel_unavailable", metadata: {} }); return true;
    }
    const requiredPermission = event.event_type === "comment" ? "instagram_manage_comments" : "instagram_manage_messages";
    if (!channel.permissions.includes(requiredPermission)) {
      await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
        channel_account_id: channel.id, decision: "blocked", reason: "channel_capability_missing",
        metadata: { eventType: event.event_type, requiredPermission } });
      return true;
    }
    const payload = event.payload as unknown as StoredCommentPayload & StoredMessagePayload;
    const comment = payload.value;
    const messaging = payload.messaging;
    const senderId = event.event_type === "comment" ? comment?.from?.id : messaging?.sender?.id;
    if (!senderId || senderId === externalAccountId) {
      await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
        channel_account_id: channel.id, decision: "ignored", reason: senderId ? "own_event" : "sender_missing", metadata: {} }); return true;
    }
    const contact = await this.domain.resolveInboundIdentity({ workspaceId: event.workspace_id,
      externalAccountId, externalContactId: senderId, username: comment?.from?.username,
      source: event.event_type === "comment" ? "comment" : "message", occurredAt: event.occurred_at });
    if (await this.repository.conversationPaused(event.workspace_id, contact.id, channel.id)) {
      await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
        contact_id: contact.id, channel_account_id: channel.id, decision: "inbox", reason: "automation_paused_by_human", metadata: {} }); return true;
    }
    const active = await this.repository.activeWaitingExecution(event.workspace_id, contact.id, channel.id);
    if (active && event.event_type !== "comment") {
      const value = event.event_type === "postback"
        ? { type: "postback", optionId: messaging?.postback?.payload ?? "" }
        : messaging?.message?.text ?? (messaging?.message?.attachments?.[0]?.type === "image"
          ? { type: "image", mediaId: messaging.message.mid ?? event.id } : "");
      const result = await this.engine.runtime.acceptInput({ executionId: active.id, sourceEventId: event.id, value });
      await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
        contact_id: contact.id, channel_account_id: channel.id, trigger_id: active.trigger_id,
        decision: "matched", reason: "active_execution_resumed", execution_id: result.execution.id, metadata: { eventType: event.event_type } });
      return true;
    }
    const candidates = await this.repository.activeRules(event.workspace_id, channel.id, event.event_type);
    let chosen: Record<string, unknown> | undefined;
    let reason = "no_rule_matched";
    for (const candidate of candidates as Record<string, unknown>[]) {
      const version = versionOf(candidate); if (!version) continue;
      if (event.event_type === "comment") {
        const evaluation = evaluateCommentTrigger({ config: keywordTriggerConfigSchema.parse(version.config), text: comment?.text,
          mediaId: comment?.media?.id, authorId: comment?.from?.id, accountId: externalAccountId });
        reason = evaluation.reason; if (evaluation.matched) { chosen = candidate; break; }
      } else if (event.event_type === "message" && candidate.type === "dm_keyword") {
        const match = matchKeyword(keywordTriggerConfigSchema.parse(version.config), messaging?.message?.text ?? "");
        if (match.matched) { chosen = candidate; reason = "dm_keyword_matched"; break; }
      } else if (event.event_type === "message" && candidate.type === "dm_catch_all") { chosen = candidate; reason = "dm_fallback"; break; }
      else if (event.event_type === "postback" && candidate.type === "postback"
        && messaging?.postback?.payload === (version.config.payload as string)) { chosen = candidate; reason = "postback_matched"; break; }
    }
    if (!chosen) {
      await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
        contact_id: contact.id, channel_account_id: channel.id, decision: "inbox", reason, metadata: { eventType: event.event_type } }); return true;
    }
    const version = versionOf(chosen)!;
    const campaignId = chosen.campaign_id as string | null;
    const enrollment = campaignId ? await this.domain.enrollContact(event.workspace_id, campaignId, contact.id, event.id) as { id?: string } : null;
    const result = await this.engine.start({ workspaceId: event.workspace_id, flowVersionId: version.flow_version_id,
      contactId: contact.id, channelAccountId: channel.id, triggerId: chosen.id as string,
      campaignId: campaignId ?? undefined, enrollmentId: enrollment?.id,
      sourceEventId: event.id, idempotencyKey: `route:${event.id}`, isTest: false,
      initialState: event.event_type === "comment" ? { entry_private_reply_comment_id: comment?.id } : {},
    });
    await this.repository.recordDecision({ workspace_id: event.workspace_id, source_event_id: event.id,
      contact_id: contact.id, channel_account_id: channel.id, trigger_id: chosen.id,
      trigger_version_id: version.id, campaign_id: campaignId, enrollment_id: enrollment?.id,
      execution_id: result.execution.id, decision: reason === "dm_fallback" ? "fallback" : "matched", reason,
      metadata: { triggerVersion: version.version_number, eventType: event.event_type } });
    return true;
  }
}

function zCatchAll(config: Record<string, unknown>) {
  if (Object.keys(config).length > 1 || (config.mode !== undefined && config.mode !== "inbox_or_flow")) throw new AppError("Configuração de fallback inválida", 400, "TRIGGER_CONFIG_INVALID");
  return { mode: "inbox_or_flow" as const };
}
function zPostback(config: Record<string, unknown>) {
  if (typeof config.payload !== "string" || config.payload.length < 1 || config.payload.length > 160) throw new AppError("Payload de postback inválido", 400, "TRIGGER_CONFIG_INVALID");
  return { payload: config.payload };
}
