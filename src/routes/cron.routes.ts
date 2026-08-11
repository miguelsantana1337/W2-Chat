import { timingSafeEqual } from "node:crypto";
import { Router } from "express";

import { env } from "../config/env.js";
import type { WebhookWorker } from "../services/webhook-worker.js";
import type { OutboundDispatcher } from "../services/outbound-dispatcher.js";
import type { MediaCaptureWorker } from "../services/media-capture-worker.js";
import type { FlowJobWorker } from "../services/flow-job-worker.js";
import type { ContactDataJobWorker } from "../services/contact-data-job-worker.js";

function validSecret(authorization: string | undefined) {
  if (!env.CRON_SECRET || !authorization?.startsWith("Bearer ")) return false;
  const received = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(env.CRON_SECRET);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function cronRouter(
  worker: WebhookWorker,
  mediaWorker: MediaCaptureWorker,
  outbox: OutboundDispatcher,
  flowJobs: FlowJobWorker,
  contactDataJobs: ContactDataJobWorker,
) {
  const router = Router();

  router.get("/process-webhooks", async (req, res, next) => {
    try {
      if (!validSecret(req.header("authorization"))) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }

      const processed = await worker.runUntilIdle(50);
      const captured = await mediaWorker.runUntilIdle(50);
      const sent = await outbox.runUntilIdle(50);
      const flowJobsProcessed = await flowJobs.runUntilIdle(50);
      const contactDataJobsProcessed = await contactDataJobs.runUntilIdle(10);
      res.json({ processed, captured, sent, flowJobsProcessed, contactDataJobsProcessed, timestamp: new Date().toISOString() });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
