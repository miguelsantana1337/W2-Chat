import { timingSafeEqual } from "node:crypto";
import { Router } from "express";

import { env } from "../config/env.js";
import type { WebhookWorker } from "../services/webhook-worker.js";

function validSecret(authorization: string | undefined) {
  if (!env.CRON_SECRET || !authorization?.startsWith("Bearer ")) return false;
  const received = Buffer.from(authorization.slice("Bearer ".length));
  const expected = Buffer.from(env.CRON_SECRET);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function cronRouter(worker: WebhookWorker) {
  const router = Router();

  router.get("/process-webhooks", async (req, res, next) => {
    try {
      if (!validSecret(req.header("authorization"))) {
        res.status(401).json({ error: "unauthorized" });
        return;
      }

      const processed = await worker.runUntilIdle(50);
      res.json({ processed, timestamp: new Date().toISOString() });
    } catch (error) {
      next(error);
    }
  });

  return router;
}

