import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import { logger } from "../lib/logger.js";
import type { OutboxFailureKind, OutboxRepository } from "../repositories/outbox.repository.js";
import type { OutboundCommandRecord } from "../types/domain.js";
import type { MetaClient } from "./meta-client.js";
import type { GenericDomainService } from "./generic-domain.service.js";
import type { ChannelPolicyService } from "./channel-policy.service.js";

interface OutboxStore extends Pick<
  OutboxRepository,
  "claim" | "markAccepted" | "markFailed"
> {}

interface MessageProvider extends Pick<MetaClient, "sendPrivateReply" | "sendText"> {}

function failureKind(error: unknown): OutboxFailureKind {
  if (!(error instanceof AppError)) return "unknown_delivery";
  if (error.code === "META_NETWORK_ERROR") return "unknown_delivery";
  if (error.code !== "META_API_ERROR") return "terminal";

  const details = error.details as { status?: number } | undefined;
  const status = details?.status;
  if (status === 408 || status === 429 || (status !== undefined && status >= 500)) {
    return "retryable";
  }
  return "terminal";
}

export class OutboundDispatcher {
  private timer?: NodeJS.Timeout;
  private activeRun?: Promise<number>;

  constructor(
    private readonly commands: OutboxStore,
    private readonly provider: MessageProvider,
    private readonly domain?: GenericDomainService,
    private readonly channelPolicy?: ChannelPolicyService,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.wake(), env.OUTBOX_POLL_INTERVAL_MS);
    this.timer.unref();
    this.wake();
    logger.info({ intervalMs: env.OUTBOX_POLL_INTERVAL_MS }, "Dispatcher da outbox iniciado");
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private wake() {
    void this.runUntilIdle().catch((error) => {
      logger.error({ err: error }, "Falha no ciclo do dispatcher da outbox");
    });
  }

  runUntilIdle(maxBatches = 10) {
    if (this.activeRun) return this.activeRun;
    const run = this.drain(maxBatches).finally(() => {
      this.activeRun = undefined;
    });
    this.activeRun = run;
    return run;
  }

  private async drain(maxBatches: number) {
    let accepted = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const claimed = await this.commands.claim(env.OUTBOX_BATCH_SIZE);
      if (claimed.length === 0) break;
      const results = await Promise.all(claimed.map((command) => this.dispatch(command)));
      accepted += results.filter(Boolean).length;
    }
    return accepted;
  }

  private async dispatch(command: OutboundCommandRecord) {
    try {
      await this.domain?.ensureCanSend(command.workspace_id, command.contact_id);
      await this.channelPolicy?.assertAutomationAllowed(command);
      const delivery = command.command_type === "private_reply"
        ? await this.provider.sendPrivateReply(
            command.workspace_id,
            command.ig_account_id,
            this.requiredCommentId(command),
            command.body,
          )
        : await this.provider.sendText(
            command.workspace_id,
            command.ig_account_id,
            this.requiredRecipientId(command),
            command.body,
          );

      await this.commands.markAccepted(
        command.id,
        delivery.recipient_id,
        delivery.message_id,
      );
      logger.info(
        {
          outboxCommandId: command.id,
          logicalMessageKey: command.logical_message_key,
          channelAccountId: command.ig_account_id,
          workspaceId: command.workspace_id,
          providerMessageId: delivery.message_id,
        },
        "Mensagem da outbox aceita pelo provider",
      );
      return true;
    } catch (error) {
      const kind = failureKind(error);
      const message = error instanceof Error ? error.message : "Erro desconhecido";
      await this.commands.markFailed(command.id, kind, message, env.OUTBOX_MAX_ATTEMPTS);
      logger.error(
        {
          err: error,
          outboxCommandId: command.id,
          logicalMessageKey: command.logical_message_key,
          failureKind: kind,
        },
        "Falha ao enviar comando da outbox",
      );
      return false;
    }
  }

  private requiredCommentId(command: OutboundCommandRecord) {
    if (!command.comment_id) {
      throw new AppError("Outbox sem comment_id", 500, "OUTBOX_INVALID_COMMAND");
    }
    return command.comment_id;
  }

  private requiredRecipientId(command: OutboundCommandRecord) {
    if (!command.recipient_id) {
      throw new AppError("Outbox sem recipient_id", 500, "OUTBOX_INVALID_COMMAND");
    }
    return command.recipient_id;
  }
}
