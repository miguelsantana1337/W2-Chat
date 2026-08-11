import { env } from "../config/env.js";
import { logger } from "../lib/logger.js";
import type { AnalyticsRepository } from "../repositories/analytics.repository.js";

interface RefreshJob { id: string; workspace_id: string; range_from: string; range_to: string; attempts: number; }

export class AnalyticsWorker {
  private timer?: NodeJS.Timeout;
  private active?: Promise<number>;
  constructor(private readonly repository: AnalyticsRepository) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => void this.runUntilIdle(), Math.max(60_000, env.WEBHOOK_POLL_INTERVAL_MS * 10));
    this.timer.unref(); void this.runUntilIdle();
  }
  stop() { if (this.timer) clearInterval(this.timer); this.timer = undefined; }
  runUntilIdle(maxBatches = 5) {
    if (this.active) return this.active;
    this.active = this.drain(maxBatches).finally(() => { this.active = undefined; }); return this.active;
  }
  private async drain(maxBatches: number) {
    const db = this.repository.database();
    const scheduled = await db.rpc("enqueue_analytics_refresh_jobs");
    if (scheduled.error) throw scheduled.error;
    let processed = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const claim = await db.rpc("claim_analytics_refresh_jobs", { p_limit: 5 });
      if (claim.error) throw claim.error;
      const jobs = (claim.data ?? []) as RefreshJob[];
      if (jobs.length === 0) break;
      for (const job of jobs) {
        try {
          const rebuild = await db.rpc("rebuild_analytics_window", { p_workspace_id: job.workspace_id, p_from: job.range_from, p_to: job.range_to });
          if (rebuild.error) throw rebuild.error;
          const alerts = await db.rpc("evaluate_operational_alerts", { p_workspace_id: job.workspace_id });
          if (alerts.error) throw alerts.error;
          await db.from("analytics_refresh_jobs").update({ status: "completed", completed_at: new Date().toISOString(),
            result: { reconciliation: rebuild.data, alertsEvaluated: alerts.data } }).eq("id", job.id);
          processed += 1;
        } catch (error) {
          const terminal = job.attempts >= 5;
          await db.from("analytics_refresh_jobs").update({ status: terminal ? "dead_letter" : "failed",
            available_at: new Date(Date.now() + Math.min(3_600_000, 2 ** job.attempts * 30_000)).toISOString(),
            last_error: (error instanceof Error ? error.message : "Falha analítica").slice(0, 2_000), locked_at: null }).eq("id", job.id);
          logger.error({ err: error, jobId: job.id }, "Falha ao reconciliar analytics");
        }
      }
    }
    return processed;
  }
}
