import { timingSafeEqual } from "node:crypto";
import { Router } from "express";

import { env } from "../config/env.js";
import type { WebhookWorker } from "../services/webhook-worker.js";
import type { OutboundDispatcher } from "../services/outbound-dispatcher.js";
import type { MediaCaptureWorker } from "../services/media-capture-worker.js";
import type { FlowJobWorker } from "../services/flow-job-worker.js";
import type { ContactDataJobWorker } from "../services/contact-data-job-worker.js";
import type { AnalyticsWorker } from "../services/analytics-worker.js";
import type { BillingWorker } from "../services/billing-worker.js";
import type { NotificationWorker } from "../services/notification-worker.js";
import type { GovernanceWorker } from "../services/governance-worker.js";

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
  analytics: AnalyticsWorker,
  billing: BillingWorker,
  notifications: NotificationWorker,
  governance: GovernanceWorker,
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
      const analyticsJobsProcessed = await analytics.runUntilIdle(5);
      const billingEventsProcessed = await billing.runUntilIdle(5);
      const notificationsProcessed = await notifications.runUntilIdle(5);
      const governanceProcessed = await governance.runUntilIdle(5);
      res.json({ processed, captured, sent, flowJobsProcessed, contactDataJobsProcessed, analyticsJobsProcessed, billingEventsProcessed, notificationsProcessed, governanceProcessed, timestamp: new Date().toISOString() });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
