import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import type { FlowRuntimeRepository } from "../repositories/flow-runtime.repository.js";
import type { FlowEngineService } from "./flow-engine.service.js";

export class FlowJobWorker {
  private timer?: NodeJS.Timeout;
  private active?: Promise<number>;

  constructor(
    private readonly repository: FlowRuntimeRepository,
    private readonly engine: FlowEngineService,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runUntilIdle(), env.WEBHOOK_POLL_INTERVAL_MS);
    this.timer.unref();
    void this.runUntilIdle();
    logger.info({ intervalMs: env.WEBHOOK_POLL_INTERVAL_MS }, "Worker de jobs de fluxo iniciado");
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  runUntilIdle(maxBatches = 10) {
    if (this.active) return this.active;
    this.active = this.drain(maxBatches).finally(() => { this.active = undefined; });
    return this.active;
  }

  private async drain(maxBatches: number) {
    let processed = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const jobs = await this.repository.claimJobs(env.WEBHOOK_BATCH_SIZE);
      if (jobs.length === 0) break;
      for (const job of jobs) {
        try {
          if (job.job_type === "delay_wake") {
            await this.engine.runtime.wake(job.execution_id, job.id);
          } else {
            await this.engine.resume(job.execution_id, `${job.job_type}:${job.id}`);
          }
          await this.repository.completeJob(job.id);
          processed += 1;
        } catch (error) {
          const message = error instanceof Error ? error.message : "Erro desconhecido";
          await this.repository.failJob(job.id, message);
          logger.error({ err: error, jobId: job.id, executionId: job.execution_id }, "Falha em job de fluxo");
        }
      }
    }
    return processed;
  }
}
