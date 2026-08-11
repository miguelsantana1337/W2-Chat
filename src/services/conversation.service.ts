import {
  buildFinalInstructions,
  containsKeyword,
  getStepDefinition,
  validateAnswer,
} from "../domain/conversation.js";
import { logger } from "../lib/logger.js";
import { AppError } from "../lib/app-error.js";
import { DependencyNotReadyError } from "../lib/dependency-not-ready.js";
import { LeadRepository } from "../repositories/lead.repository.js";
import type { WebhookEventRecord } from "../types/domain.js";
import type { MetaCommentValue, MetaMessagingEvent } from "../types/meta.js";
import { MetaClient } from "./meta-client.js";
import { SettingsService } from "./settings.service.js";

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
    private readonly meta: MetaClient,
    private readonly settings: SettingsService,
  ) {}

  async process(event: WebhookEventRecord) {
    if (event.event_type === "comment") {
      await this.processComment(event.payload as StoredCommentPayload);
      return;
    }

    if (event.event_type === "message") {
      await this.processMessage(event.payload as StoredMessagePayload);
      return;
    }

    logger.debug({ eventType: event.event_type }, "Webhook ignorado por não fazer parte do fluxo");
  }

  private async processComment(payload: StoredCommentPayload) {
    const settings = await this.settings.getRuntimeSettings();
    if (!settings.metaIgAccountId) {
      throw new AppError("Conta do Instagram não configurada", 503, "META_NOT_CONFIGURED");
    }
    const comment = payload.value;
    const commentId = comment?.id;
    const commentText = comment?.text ?? "";
    const accountId = payload.accountId ?? settings.metaIgAccountId;

    if (
      accountId !== settings.metaIgAccountId ||
      !commentId ||
      !containsKeyword(commentText, settings.giveawayKeyword)
    ) {
      return;
    }

    const trigger = await this.leads.createCommentTrigger({
      commentId,
      igAccountId: accountId,
      mediaId: comment.media?.id,
      username: comment.from?.username,
      keyword: settings.giveawayKeyword,
    });

    if (trigger.status === "sent" || trigger.status === "ignored") return;

    if (comment.from?.id) {
      const existingLead = await this.leads.findLeadByScopedUser(accountId, comment.from.id);
      if (existingLead) {
        await this.leads.markCommentIgnored(trigger.id);
        return;
      }
    }

    const initialMessage = settings.welcomeMessage.replace(
      /\{\{keyword\}\}/g,
      settings.giveawayKeyword,
    );

    try {
      let recipientId = trigger.recipient_igsid;
      let messageId = trigger.provider_message_id;

      if (!recipientId || !messageId) {
        const delivery = await this.meta.sendPrivateReply(commentId, initialMessage);
        recipientId = delivery.recipient_id;
        messageId = delivery.message_id;
        await this.leads.recordCommentDelivery(trigger.id, recipientId, messageId);
      }

      const user = await this.leads.upsertInstagramUser({
        igAccountId: accountId,
        scopedUserId: recipientId,
        username: comment.from?.username,
      });
      const lead = await this.leads.ensureLead({
        instagramUserId: user.id,
        commentId,
        mediaId: comment.media?.id,
        keyword: settings.giveawayKeyword,
      });

      await this.leads.markCommentSent(trigger.id, recipientId, messageId);
      await this.leads.logOutboundMessage({
        leadId: lead.id,
        kind: "private_reply",
        recipientId,
        providerMessageId: messageId,
        text: initialMessage,
      });
    } catch (error) {
      await this.leads.markCommentFailed(
        trigger.id,
        error instanceof Error ? error.message : "Erro desconhecido",
      );
      throw error;
    }
  }

  private async processMessage(payload: StoredMessagePayload) {
    const settings = await this.settings.getRuntimeSettings();
    if (!settings.metaIgAccountId) {
      throw new AppError("Conta do Instagram não configurada", 503, "META_NOT_CONFIGURED");
    }
    const accountId = payload.accountId ?? settings.metaIgAccountId;
    const event = payload.messaging;
    const message = event?.message;
    const senderId = event?.sender?.id;

    if (
      accountId !== settings.metaIgAccountId ||
      !message ||
      !senderId ||
      senderId === accountId ||
      message.is_echo ||
      message.is_self ||
      message.is_deleted
    ) {
      return;
    }

    const user = await this.leads.upsertInstagramUser({
      igAccountId: accountId,
      scopedUserId: senderId,
    });
    const lead = await this.leads.findLeadByUserId(user.id);
    if (!lead) {
      if (await this.leads.hasPotentialPendingCommentTrigger(accountId, senderId)) {
        throw new DependencyNotReadyError();
      }
      logger.info(
        { channelAccountId: accountId, reason: "unrelated_message_without_lead" },
        "Mensagem recebida sem automação relacionada",
      );
      return;
    }

    const providerMessageId = message.mid ?? `missing-mid-${event?.timestamp ?? Date.now()}`;
    const images = (message.attachments ?? [])
      .filter((attachment) => attachment.type?.toLowerCase() === "image")
      .map((attachment) => ({
        type: "image",
        url: attachment.payload?.url,
      }));

    const existingInbound = await this.leads.getInboundMessage(providerMessageId);
    if (existingInbound?.responded_at) return;
    if (existingInbound?.response_text && existingInbound.response_kind) {
      await this.respondToInbound(
        lead.id,
        providerMessageId,
        senderId,
        existingInbound.response_text,
        existingInbound.response_kind,
      );
      return;
    }

    await this.leads.startInboundMessage({
      leadId: lead.id,
      providerMessageId,
      senderId,
      messageText: message.text,
      messageType: images.length > 0 ? "image" : message.text ? "text" : "other",
    });

    if (images.length > 0) {
      const text = settings.proofReceivedMessage;
      await this.leads.recordProof({
        leadId: lead.id,
        expectedStep: "proof",
        providerMessageId,
        attachments: images,
        responseText: text,
      });
      await this.respondToInbound(
        lead.id,
        providerMessageId,
        senderId,
        text,
        "acknowledgement",
      );
      return;
    }

    const text = message.text?.trim();
    if (!text) return;

    if (lead.current_step === "proof") {
      const responseText = settings.proofReminderMessage;
      await this.leads.prepareInboundResponse(providerMessageId, responseText, "question");
      await this.respondToInbound(
        lead.id,
        providerMessageId,
        senderId,
        responseText,
        "question",
      );
      return;
    }

    if (lead.current_step === "complete") {
      if (lead.status === "awaiting_validation") {
        const responseText = settings.alreadyReceivedMessage;
        await this.leads.prepareInboundResponse(providerMessageId, responseText, "acknowledgement");
        await this.respondToInbound(
          lead.id,
          providerMessageId,
          senderId,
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
      await this.leads.prepareInboundResponse(providerMessageId, validation.message, "question");
      await this.respondToInbound(
        lead.id,
        providerMessageId,
        senderId,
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
      leadId: lead.id,
      expectedStep: lead.current_step,
      questionKey: definition.key,
      answer: validation.value,
      providerMessageId,
      responseText: nextMessage,
      responseKind,
    });

    await this.respondToInbound(
      lead.id,
      providerMessageId,
      senderId,
      nextMessage,
      responseKind,
    );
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

  private async respondToInbound(
    leadId: string,
    inboundMessageId: string,
    recipientId: string,
    text: string,
    kind: "question" | "instructions" | "acknowledgement",
  ) {
    const delivery = await this.meta.sendText(recipientId, text);
    await this.leads.markInboundResponded(inboundMessageId, delivery.message_id);
    await this.leads.logOutboundMessage({
      leadId,
      kind,
      recipientId,
      providerMessageId: delivery.message_id,
      text,
    });
  }
}
