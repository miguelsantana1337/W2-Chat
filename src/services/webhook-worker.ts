import { env } from "../config/env.js";
import { DependencyNotReadyError } from "../lib/dependency-not-ready.js";
import { logger } from "../lib/logger.js";
import type { WebhookEventRecord } from "../types/domain.js";

interface WebhookEventStore {
  claim(batchSize: number): Promise<WebhookEventRecord[]>;
  markProcessed(id: string): Promise<void>;
  markFailed(id: string, errorMessage: string, attempts: number, maxAttempts: number): Promise<void>;
  markDependencyNotReady(id: string, attempts: number, maxAttempts: number): Promise<void>;
  tryAcquireConversationLock(
    workspaceId: string,
    conversationKey: string,
    ownerId: string,
    ttlSeconds: number,
  ): Promise<boolean>;
  releaseConversationLock(workspaceId: string, conversationKey: string, ownerId: string): Promise<void>;
  deferForConversationLock(id: string): Promise<void>;
}

interface WebhookEventProcessor {
  process(event: WebhookEventRecord): Promise<void>;
}

export class WebhookWorker {
  private timer?: NodeJS.Timeout;
  private activeRun?: Promise<number>;
  private rerunRequested = false;

  constructor(
    private readonly events: WebhookEventStore,
    private readonly conversations: WebhookEventProcessor,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.wake(), env.WEBHOOK_POLL_INTERVAL_MS);
    this.timer.unref();
    this.wake();
    logger.info({ intervalMs: env.WEBHOOK_POLL_INTERVAL_MS }, "Worker de webhooks iniciado");
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  wake() {
    void this.runUntilIdle();
  }

  runUntilIdle(maxBatches = 10) {
    if (this.activeRun) {
      this.rerunRequested = true;
      return this.activeRun;
    }

    const run = this.drain(maxBatches).finally(() => {
      this.activeRun = undefined;
      if (this.rerunRequested && !process.env.VERCEL) this.wake();
    });
    this.activeRun = run;
    return run;
  }

  private async drain(maxBatches: number) {
    let processed = 0;
    try {
      let batches = 0;
      do {
        this.rerunRequested = false;
        const claimed = await this.events.claim(env.WEBHOOK_BATCH_SIZE);
        if (claimed.length === 0) break;

        const results = await Promise.all(claimed.map((event) => this.processEvent(event)));
        processed += results.filter(Boolean).length;
        batches += 1;
      } while ((this.rerunRequested || batches < maxBatches) && batches < maxBatches);
    } catch (error) {
      logger.error({ err: error }, "Falha no ciclo do worker de webhooks");
    }
    return processed;
  }

  private async processEvent(event: WebhookEventRecord) {
    const acquired = await this.events.tryAcquireConversationLock(
      event.workspace_id,
      event.conversation_key,
      event.id,
      env.WEBHOOK_CONVERSATION_LOCK_TTL_SECONDS,
    );
    if (!acquired) {
      await this.events.deferForConversationLock(event.id);
      logger.debug(
        { eventId: event.id, conversationKey: event.conversation_key },
        "Webhook adiado por conversa em processamento",
      );
      return false;
    }

    try {
      await this.conversations.process(event);
      await this.events.markProcessed(event.id);
      logger.debug(
        {
          eventId: event.id,
          providerEventId: event.provider_event_id,
          channelAccountId: event.ig_account_id,
          conversationKey: event.conversation_key,
        },
        "Webhook processado",
      );
      return true;
    } catch (error) {
      if (error instanceof DependencyNotReadyError) {
        await this.events.markDependencyNotReady(
          event.id,
          event.attempts,
          env.WEBHOOK_MAX_ATTEMPTS,
        );
        logger.info(
          {
            eventId: event.id,
            providerEventId: event.provider_event_id,
            conversationKey: event.conversation_key,
            reason: error.code,
          },
          "Webhook aguardando dependência da conversa",
        );
        return false;
      }

      const message = error instanceof Error ? error.message : "Erro desconhecido";
      logger.error(
        {
          err: error,
          eventId: event.id,
          providerEventId: event.provider_event_id,
          channelAccountId: event.ig_account_id,
          conversationKey: event.conversation_key,
        },
        "Falha ao processar webhook",
      );
      await this.events.markFailed(
        event.id,
        message,
        event.attempts,
        env.WEBHOOK_MAX_ATTEMPTS,
      );
      return false;
    } finally {
      try {
        await this.events.releaseConversationLock(event.workspace_id, event.conversation_key, event.id);
      } catch (error) {
        logger.error(
          { err: error, eventId: event.id, conversationKey: event.conversation_key },
          "Falha ao liberar lock da conversa",
        );
      }
    }
  }
}
