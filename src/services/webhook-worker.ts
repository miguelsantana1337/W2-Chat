import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import { WebhookRepository } from "../repositories/webhook.repository.js";
import { ConversationService } from "./conversation.service.js";

export class WebhookWorker {
  private timer?: NodeJS.Timeout;
  private activeRun?: Promise<number>;
  private rerunRequested = false;

  constructor(
    private readonly events: WebhookRepository,
    private readonly conversations: ConversationService,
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

        for (const event of claimed) {
          try {
            await this.conversations.process(event);
            await this.events.markProcessed(event.id);
            processed += 1;
            logger.debug(
              {
                eventId: event.id,
                providerEventId: event.provider_event_id,
                channelAccountId: event.ig_account_id,
              },
              "Webhook processado",
            );
          } catch (error) {
            const message = error instanceof Error ? error.message : "Erro desconhecido";
            logger.error(
              {
                err: error,
                eventId: event.id,
                providerEventId: event.provider_event_id,
                channelAccountId: event.ig_account_id,
              },
              "Falha ao processar webhook",
            );
            await this.events.markFailed(
              event.id,
              message,
              event.attempts,
              env.WEBHOOK_MAX_ATTEMPTS,
            );
          }
        }
        batches += 1;
      } while ((this.rerunRequested || batches < maxBatches) && batches < maxBatches);
    } catch (error) {
      logger.error({ err: error }, "Falha no ciclo do worker de webhooks");
    }
    return processed;
  }
}
