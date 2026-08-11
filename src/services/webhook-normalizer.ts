import { createHash } from "node:crypto";

import type { NewWebhookEvent } from "../repositories/webhook.repository.js";
import type { MetaWebhookBody } from "../types/meta.js";

export const NORMALIZED_WEBHOOK_VERSION = 1;
export type NormalizedWebhookEvent = Omit<NewWebhookEvent, "workspaceId">;

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

function timestampToIso(value: number | undefined, fallback: Date) {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
    return { value: fallback.toISOString(), source: "received_at_fallback" as const };
  }

  const milliseconds = value < 1_000_000_000_000 ? value * 1_000 : value;
  const date = new Date(milliseconds);
  if (Number.isNaN(date.getTime())) {
    return { value: fallback.toISOString(), source: "received_at_fallback" as const };
  }
  return { value: date.toISOString(), source: "provider" as const };
}

function conversationKey(accountId: string | undefined, contactId: string | undefined, fallback: string) {
  return `${accountId ?? "unknown-account"}:${contactId ?? `event:${fallback}`}`;
}

export function normalizeMetaWebhook(
  body: MetaWebhookBody,
  receivedAt = new Date(),
): NormalizedWebhookEvent[] {
  const events: NormalizedWebhookEvent[] = [];

  for (const entry of body.entry ?? []) {
    const accountId = entry.id;

    for (const messaging of entry.messaging ?? []) {
      const messageId = messaging.message?.mid ?? messaging.postback?.mid;
      const rawIdentity = {
        object: body.object ?? "instagram",
        accountId,
        messaging,
      };
      const providerEventId = messageId
        ? `${messaging.postback ? "postback" : "message"}:${messageId}`
        : `messaging:${hash(rawIdentity)}`;
      const occurredAt = timestampToIso(messaging.timestamp ?? entry.time, receivedAt);
      const senderId = messaging.sender?.id;
      const recipientId = messaging.recipient?.id;
      const contactId = senderId && senderId !== accountId ? senderId : recipientId;
      const payload = {
        schemaVersion: NORMALIZED_WEBHOOK_VERSION,
        timestampSource: occurredAt.source,
        ...rawIdentity,
      };
      events.push({
        providerEventId,
        eventType: messaging.postback ? "postback" : messaging.message ? "message" : "messaging_other",
        igAccountId: accountId,
        conversationKey: conversationKey(accountId, contactId, providerEventId),
        occurredAt: occurredAt.value,
        receivedAt: receivedAt.toISOString(),
        payloadVersion: NORMALIZED_WEBHOOK_VERSION,
        payload,
      });
    }

    const changes = [...(entry.changes ?? [])];
    if (entry.field) {
      changes.push({ field: entry.field, value: entry.value });
    }

    for (const change of changes) {
      const field = change.field ?? "unknown";
      const rawIdentity = {
        object: body.object ?? "instagram",
        accountId,
        field,
        value: change.value ?? {},
      };
      const commentId = field === "comments" || field === "live_comments"
        ? change.value?.id
        : undefined;
      const providerEventId = commentId ? `comment:${commentId}` : `${field}:${hash(rawIdentity)}`;
      const occurredAt = timestampToIso(entry.time, receivedAt);
      const payload = {
        schemaVersion: NORMALIZED_WEBHOOK_VERSION,
        timestampSource: occurredAt.source,
        ...rawIdentity,
      };
      events.push({
        providerEventId,
        eventType: field === "comments" || field === "live_comments" ? "comment" : field,
        igAccountId: accountId,
        conversationKey: conversationKey(accountId, change.value?.from?.id, providerEventId),
        occurredAt: occurredAt.value,
        receivedAt: receivedAt.toISOString(),
        payloadVersion: NORMALIZED_WEBHOOK_VERSION,
        payload,
      });
    }
  }

  return events;
}
