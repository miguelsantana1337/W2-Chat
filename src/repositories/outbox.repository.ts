import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import type { OutboundCommandRecord } from "../types/domain.js";

export type OutboxFailureKind = "retryable" | "terminal" | "unknown_delivery";

export class OutboxRepository {
  constructor(private readonly db: SupabaseClient) {}

  async claim(batchSize: number) {
    const { data, error } = await this.db.rpc("claim_outbound_commands", {
      p_limit: batchSize,
    });
    if (error) {
      throw new AppError("Falha ao reservar outbox", 500, "OUTBOX_CLAIM_ERROR", error);
    }
    return (data ?? []) as OutboundCommandRecord[];
  }

  async markAccepted(
    commandId: string,
    providerRecipientId: string,
    providerMessageId: string,
  ) {
    const { error } = await this.db.rpc("complete_outbound_command", {
      p_command_id: commandId,
      p_provider_recipient_id: providerRecipientId,
      p_provider_message_id: providerMessageId,
    });
    if (error) {
      throw new AppError("Falha ao concluir outbox", 500, "OUTBOX_UPDATE_ERROR", error);
    }
  }

  async markFailed(
    commandId: string,
    kind: OutboxFailureKind,
    message: string,
    maxAttempts: number,
  ) {
    const { error } = await this.db.rpc("fail_outbound_command", {
      p_command_id: commandId,
      p_failure_kind: kind,
      p_error: message.slice(0, 2_000),
      p_max_attempts: maxAttempts,
    });
    if (error) {
      throw new AppError("Falha ao registrar outbox", 500, "OUTBOX_UPDATE_ERROR", error);
    }
  }
}
