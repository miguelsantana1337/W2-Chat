import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import type { WebhookEventRecord } from "../types/domain.js";

export interface NewWebhookEvent {
  providerEventId: string;
  eventType: string;
  igAccountId?: string;
  conversationKey: string;
  occurredAt: string;
  receivedAt: string;
  payloadVersion: number;
  payload: Record<string, unknown>;
}

export class WebhookRepository {
  constructor(private readonly db: SupabaseClient) {}

  async enqueue(events: NewWebhookEvent[]) {
    if (events.length === 0) return;

    const { error } = await this.db.from("webhook_events").upsert(
      events.map((event) => ({
        provider_event_id: event.providerEventId,
        event_type: event.eventType,
        ig_account_id: event.igAccountId ?? null,
        conversation_key: event.conversationKey,
        occurred_at: event.occurredAt,
        received_at: event.receivedAt,
        payload_version: event.payloadVersion,
        payload: event.payload,
      })),
      { onConflict: "provider_event_id", ignoreDuplicates: true },
    );

    if (error) {
      throw new AppError("Falha ao persistir webhook", 500, "WEBHOOK_PERSISTENCE_ERROR", error);
    }
  }

  async claim(batchSize: number) {
    const { data, error } = await this.db.rpc("claim_webhook_events", {
      p_limit: batchSize,
    });

    if (error) {
      throw new AppError("Falha ao reservar webhooks", 500, "WEBHOOK_CLAIM_ERROR", error);
    }

    return (data ?? []) as WebhookEventRecord[];
  }

  async markProcessed(id: string) {
    const { error } = await this.db
      .from("webhook_events")
      .update({
        status: "processed",
        processed_at: new Date().toISOString(),
        locked_at: null,
        last_error: null,
      })
      .eq("id", id);

    if (error) {
      throw new AppError("Falha ao concluir webhook", 500, "WEBHOOK_UPDATE_ERROR", error);
    }
  }

  async tryAcquireConversationLock(
    conversationKey: string,
    ownerId: string,
    ttlSeconds: number,
  ) {
    const { data, error } = await this.db.rpc("try_acquire_conversation_lock", {
      p_conversation_key: conversationKey,
      p_owner_id: ownerId,
      p_ttl_seconds: ttlSeconds,
    });
    if (error) {
      throw new AppError("Falha ao reservar conversa", 500, "CONVERSATION_LOCK_ERROR", error);
    }
    return data === true;
  }

  async releaseConversationLock(conversationKey: string, ownerId: string) {
    const { error } = await this.db.rpc("release_conversation_lock", {
      p_conversation_key: conversationKey,
      p_owner_id: ownerId,
    });
    if (error) {
      throw new AppError("Falha ao liberar conversa", 500, "CONVERSATION_LOCK_ERROR", error);
    }
  }

  async deferForConversationLock(id: string) {
    const { error } = await this.db.rpc("defer_webhook_for_conversation_lock", {
      p_event_id: id,
    });
    if (error) {
      throw new AppError("Falha ao reagendar webhook", 500, "WEBHOOK_UPDATE_ERROR", error);
    }
  }

  async markDependencyNotReady(id: string, attempts: number, maxAttempts: number) {
    const exhausted = attempts >= maxAttempts;
    const retryDelaySeconds = Math.min(15, 2 ** Math.min(attempts, 4));
    const { error } = await this.db
      .from("webhook_events")
      .update({
        status: exhausted ? "dead_letter" : "failed",
        available_at: new Date(Date.now() + retryDelaySeconds * 1_000).toISOString(),
        locked_at: null,
        last_error: exhausted
          ? "dependency_not_ready_exhausted"
          : "dependency_not_ready",
      })
      .eq("id", id);
    if (error) {
      throw new AppError("Falha ao reagendar dependência", 500, "WEBHOOK_UPDATE_ERROR", error);
    }
  }

  async markFailed(id: string, errorMessage: string, attempts: number, maxAttempts: number) {
    const retryDelaySeconds = Math.min(300, 2 ** Math.min(attempts, 8));
    const availableAt = new Date(Date.now() + retryDelaySeconds * 1_000).toISOString();

    const { error } = await this.db
      .from("webhook_events")
      .update({
        status: attempts >= maxAttempts ? "dead_letter" : "failed",
        available_at: availableAt,
        locked_at: null,
        last_error: errorMessage.slice(0, 2_000),
      })
      .eq("id", id);

    if (error) {
      throw new AppError("Falha ao registrar erro do webhook", 500, "WEBHOOK_UPDATE_ERROR", error);
    }
  }
}
