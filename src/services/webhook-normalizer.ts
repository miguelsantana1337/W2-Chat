import { createHash } from "node:crypto";

import type { NewWebhookEvent } from "../repositories/webhook.repository.js";
import type { MetaWebhookBody } from "../types/meta.js";

export const NORMALIZED_WEBHOOK_VERSION = 1;

function hash(value: unknown) {
  return createHash("sha256").update(JSON.stringify(value)).digest("hex");
}

export function normalizeMetaWebhook(body: MetaWebhookBody): NewWebhookEvent[] {
  const events: NewWebhookEvent[] = [];

  for (const entry of body.entry ?? []) {
    const accountId = entry.id;

    for (const messaging of entry.messaging ?? []) {
      const messageId = messaging.message?.mid;
      const payload = {
        schemaVersion: NORMALIZED_WEBHOOK_VERSION,
        object: body.object ?? "instagram",
        accountId,
        messaging,
      };
      events.push({
        providerEventId: messageId ? `message:${messageId}` : `messaging:${hash(payload)}`,
        eventType: messaging.message ? "message" : "messaging_other",
        igAccountId: accountId,
        payload,
      });
    }

    const changes = [...(entry.changes ?? [])];
    if (entry.field) {
      changes.push({ field: entry.field, value: entry.value });
    }

    for (const change of changes) {
      const field = change.field ?? "unknown";
      const payload = {
        schemaVersion: NORMALIZED_WEBHOOK_VERSION,
        object: body.object ?? "instagram",
        accountId,
        field,
        value: change.value ?? {},
      };
      const commentId = field === "comments" || field === "live_comments"
        ? change.value?.id
        : undefined;
      events.push({
        providerEventId: commentId ? `comment:${commentId}` : `${field}:${hash(payload)}`,
        eventType: field === "comments" || field === "live_comments" ? "comment" : field,
        igAccountId: accountId,
        payload,
      });
    }
  }

  return events;
}
