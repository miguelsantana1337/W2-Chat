import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import { logger } from "../lib/logger.js";
import type { MediaCaptureRepository } from "../repositories/media-capture.repository.js";
import type { MediaCaptureJobRecord } from "../types/domain.js";
import { downloadPrivateImage, MediaCaptureError } from "./media-downloader.js";

interface MediaCaptureStore extends Pick<
  MediaCaptureRepository,
  "claim" | "upload" | "markCaptured" | "markFailed"
> {}

const extensionByMime: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
};

export class MediaCaptureWorker {
  private timer?: NodeJS.Timeout;
  private activeRun?: Promise<number>;

  constructor(
    private readonly captures: MediaCaptureStore,
    private readonly downloader = downloadPrivateImage,
  ) {}

  start() {
    if (this.timer) return;
    this.timer = setInterval(() => this.wake(), env.MEDIA_POLL_INTERVAL_MS);
    this.timer.unref();
    this.wake();
    logger.info({ intervalMs: env.MEDIA_POLL_INTERVAL_MS }, "Worker de mídia iniciado");
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private wake() {
    void this.runUntilIdle().catch((error) => {
      logger.error({ err: error }, "Falha no ciclo do worker de mídia");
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
    let captured = 0;
    for (let batch = 0; batch < maxBatches; batch += 1) {
      const jobs = await this.captures.claim(env.MEDIA_BATCH_SIZE);
      if (jobs.length === 0) break;
      const results = await Promise.all(jobs.map((job) => this.capture(job)));
      captured += results.filter(Boolean).length;
    }
    return captured;
  }

  private async capture(job: MediaCaptureJobRecord) {
    try {
      const downloaded = await this.downloader(job.source_url, {
        maxBytes: env.MEDIA_MAX_BYTES,
        timeoutMs: env.MEDIA_DOWNLOAD_TIMEOUT_MS,
        allowedHostSuffixes: env.mediaAllowedHostSuffixes,
      });
      const extension = extensionByMime[downloaded.mimeType];
      const storagePath = `${job.workspace_id}/${job.lead_id}/${job.lead_media_id}.${extension}`;
      await this.captures.upload(storagePath, downloaded.bytes, downloaded.mimeType);
      await this.captures.markCaptured(
        job.id,
        storagePath,
        downloaded.mimeType,
        downloaded.sizeBytes,
      );
      logger.info(
        {
          mediaCaptureJobId: job.id,
          workspaceId: job.workspace_id,
          leadId: job.lead_id,
          sizeBytes: downloaded.sizeBytes,
        },
        "Mídia capturada em storage privado",
      );
      return true;
    } catch (error) {
      const retryable = error instanceof MediaCaptureError
        ? error.retryable
        : error instanceof AppError && error.code === "MEDIA_STORAGE_ERROR";
      const errorCode = error instanceof MediaCaptureError ? error.code : "MEDIA_CAPTURE_ERROR";
      await this.captures.markFailed(job.id, errorCode, retryable, env.MEDIA_MAX_ATTEMPTS);
      logger.error(
        { err: error, mediaCaptureJobId: job.id, leadId: job.lead_id, errorCode },
        "Falha ao capturar mídia",
      );
      return false;
    }
  }
}
