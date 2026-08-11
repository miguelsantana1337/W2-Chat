import {
  buildFinalInstructions,
  containsKeyword,
  getStepDefinition,
  validateAnswer,
} from "../domain/conversation.js";
import { logger } from "../lib/logger.js";
import { DependencyNotReadyError } from "../lib/dependency-not-ready.js";
import { LeadRepository } from "../repositories/lead.repository.js";
import type { WebhookEventRecord } from "../types/domain.js";
import type { MetaCommentValue, MetaMessagingEvent } from "../types/meta.js";
import { SettingsService } from "./settings.service.js";
import type { GenericDomainService } from "./generic-domain.service.js";
import { featureFlags } from "../config/runtime-feature-flags.js";
import type { AutomationService } from "./automation.service.js";

interface StoredCommentPayload {
  accountId?: string;
  value?: MetaCommentValue;
}

interface StoredMessagePayload {
  accountId?: string;
  messaging?: MetaMessagingEvent;
}

export class ConversationService {
  constructor(
    private readonly leads: LeadRepository,
    private readonly settings: SettingsService,
    private readonly domain?: GenericDomainService,
    private readonly automation?: AutomationService,
  ) {}

  async process(event: WebhookEventRecord) {
    if (await this.automation?.tryRoute(event)) return;
    if (!featureFlags.isEnabled("legacyGiveawayRuntime", event.workspace_id)) {
      logger.info(
        { workspaceId: event.workspace_id, eventType: event.event_type },
        "Runtime legado desabilitado por feature flag",
      );
      return;
    }
    if (event.event_type === "comment") {
      await this.processComment(
        event.workspace_id,
        event.ig_account_id,
        event.payload as StoredCommentPayload,
        event.occurred_at,
      );
      return;
    }

    if (event.event_type === "message") {
      await this.processMessage(
        event.workspace_id,
        event.ig_account_id,
        event.payload as StoredMessagePayload,
        event.occurred_at,
      );
      return;
    }

    logger.debug({ eventType: event.event_type }, "Webhook ignorado por não fazer parte do fluxo");
  }

  private async processComment(
    workspaceId: string,
    trustedAccountId: string | null,
    payload: StoredCommentPayload,
    occurredAt: string,
  ) {
    const settings = await this.settings.getRuntimeSettings(workspaceId);
    const comment = payload.value;
    const commentId = comment?.id;
    const commentText = comment?.text ?? "";
    const accountId = trustedAccountId;

    if (
      !accountId ||
      (payload.accountId !== undefined && payload.accountId !== accountId) ||
      !commentId ||
      !containsKeyword(commentText, settings.giveawayKeyword)
    ) {
      return;
    }

    const contact = comment.from?.id && this.domain
      ? await this.domain.resolveInboundIdentity({
          workspaceId,
          externalAccountId: accountId,
          externalContactId: comment.from.id,
          username: comment.from.username,
          source: "comment",
          occurredAt,
        })
      : null;

    const trigger = await this.leads.createCommentTrigger({
      workspaceId,
      commentId,
      igAccountId: accountId,
      mediaId: comment.media?.id,
      username: comment.from?.username,
      keyword: settings.giveawayKeyword,
    });

    if (trigger.status === "sent" || trigger.status === "ignored") return;

    if (comment.from?.id) {
      const existingLead = await this.leads.findLeadByScopedUser(
        workspaceId,
        accountId,
        comment.from.id,
      );
      if (existingLead) {
        await this.leads.markCommentIgnored(workspaceId, trigger.id);
        return;
      }
    }

    const initialMessage = settings.welcomeMessage.replace(
      /\{\{keyword\}\}/g,
      settings.giveawayKeyword,
    );

    if (trigger.recipient_igsid && trigger.provider_message_id) {
      const recipientId = trigger.recipient_igsid;
      const messageId = trigger.provider_message_id;
      const user = await this.leads.upsertInstagramUser({
        workspaceId,
        igAccountId: accountId,
        scopedUserId: recipientId,
        username: comment.from?.username,
      });
      const lead = await this.leads.ensureLead({
        workspaceId,
        instagramUserId: user.id,
        commentId,
        mediaId: comment.media?.id,
        keyword: settings.giveawayKeyword,
      });
      if (contact) await this.domain?.linkLegacyLead(workspaceId, lead.id, contact.id);

      await this.leads.markCommentSent(workspaceId, trigger.id, recipientId, messageId);
      await this.leads.logOutboundMessage({
        workspaceId,
        leadId: lead.id,
        kind: "private_reply",
        recipientId,
        providerMessageId: messageId,
        text: initialMessage,
      });
      return;
    }

    await this.leads.queuePrivateReply({
      workspaceId,
      triggerId: trigger.id,
      contactId: contact?.id,
      igAccountId: accountId,
      commentId,
      body: initialMessage,
    });
  }

  private async processMessage(
    workspaceId: string,
    trustedAccountId: string | null,
    payload: StoredMessagePayload,
    occurredAt: string,
  ) {
    const settings = await this.settings.getRuntimeSettings(workspaceId);
    const accountId = trustedAccountId;
    const event = payload.messaging;
    const message = event?.message;
    const senderId = event?.sender?.id;

    if (
      !accountId ||
      (payload.accountId !== undefined && payload.accountId !== accountId) ||
      !message ||
      !senderId ||
      senderId === accountId ||
      message.is_echo ||
      message.is_self ||
      message.is_deleted
    ) {
      return;
    }

    const contact = this.domain
      ? await this.domain.resolveInboundIdentity({
          workspaceId,
          externalAccountId: accountId,
          externalContactId: senderId,
          source: "message",
          occurredAt,
        })
      : null;

    const user = await this.leads.upsertInstagramUser({
      workspaceId,
      igAccountId: accountId,
      scopedUserId: senderId,
    });
    const lead = await this.leads.findLeadByUserId(workspaceId, user.id);
    if (!lead) {
      if (await this.leads.hasPotentialPendingCommentTrigger(workspaceId, accountId, senderId)) {
        throw new DependencyNotReadyError();
      }
      logger.info(
        { channelAccountId: accountId, reason: "unrelated_message_without_lead" },
        "Mensagem recebida sem automação relacionada",
      );
      return;
    }
    if (contact) await this.domain?.linkLegacyLead(workspaceId, lead.id, contact.id);

    const providerMessageId = message.mid ?? `missing-mid-${event?.timestamp ?? Date.now()}`;
    const images = (message.attachments ?? [])
      .filter((attachment) => attachment.type?.toLowerCase() === "image")
      .map((attachment) => ({
        type: "image",
        url: attachment.payload?.url,
      }));

    const existingInbound = await this.leads.getInboundMessage(workspaceId, providerMessageId);
    if (existingInbound?.responded_at) return;
    if (existingInbound?.response_text && existingInbound.response_kind) {
      await this.leads.ensureInboundResponseQueued(workspaceId, providerMessageId);
      return;
    }

    await this.leads.startInboundMessage({
      workspaceId,
      leadId: lead.id,
      providerMessageId,
      senderId,
      messageText: message.text,
      messageType: images.length > 0 ? "image" : message.text ? "text" : "other",
    });

    if (images.length > 0) {
      const text = settings.proofReceivedMessage;
      await this.leads.recordProof({
        workspaceId,
        leadId: lead.id,
        expectedStep: "proof",
        providerMessageId,
        attachments: images,
        responseText: text,
      });
      return;
    }

    const text = message.text?.trim();
    if (!text) return;

    if (lead.current_step === "proof") {
      const responseText = settings.proofReminderMessage;
      await this.leads.prepareInboundResponse(workspaceId, providerMessageId, responseText, "question");
      return;
    }

    if (lead.current_step === "complete") {
      if (lead.status === "awaiting_validation") {
        const responseText = settings.alreadyReceivedMessage;
        await this.leads.prepareInboundResponse(
          workspaceId,
          providerMessageId,
          responseText,
          "acknowledgement",
        );
      }
      return;
    }

    const definition = getStepDefinition(lead.current_step);
    if (!definition) return;

    const validation = validateAnswer(definition.key, text);
    if (!validation.valid) {
      await this.leads.prepareInboundResponse(
        workspaceId,
        providerMessageId,
        validation.message,
        "question",
      );
      return;
    }

    const nextMessage = definition.key === "gift_recipient"
      ? buildFinalInstructions(settings.requiredInstagramProfiles, settings.finalInstructions)
      : this.nextPrompt(definition.key, settings);
    const responseKind = definition.key === "gift_recipient" ? "instructions" : "question";
    await this.leads.recordAnswer({
      workspaceId,
      leadId: lead.id,
      expectedStep: lead.current_step,
      questionKey: definition.key,
      answer: validation.value,
      providerMessageId,
      responseText: nextMessage,
      responseKind,
    });

  }

  private nextPrompt(
    key: "name" | "whatsapp" | "city" | "neighborhood",
    settings: Awaited<ReturnType<SettingsService["getRuntimeSettings"]>>,
  ) {
    const prompts = {
      name: settings.askWhatsappMessage,
      whatsapp: settings.askCityMessage,
      city: settings.askNeighborhoodMessage,
      neighborhood: settings.askGiftRecipientMessage,
    };
    return prompts[key];
  }

}
