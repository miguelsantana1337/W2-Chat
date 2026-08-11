import { Router, type Request } from "express";

import { AppError } from "../lib/app-error.js";
import { scheduleBackground } from "../lib/background.js";
import type { WebhookRepository } from "../repositories/webhook.repository.js";
import type { WebhookWorker } from "../services/webhook-worker.js";
import type { SettingsService } from "../services/settings.service.js";
import type { OutboundDispatcher } from "../services/outbound-dispatcher.js";
import type { MediaCaptureWorker } from "../services/media-capture-worker.js";
import { normalizeMetaWebhook } from "../services/webhook-normalizer.js";
import type { MetaWebhookBody } from "../types/meta.js";
import { verifyMetaSignature } from "../utils/signature.js";

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export function metaWebhookRouter(
  events: WebhookRepository,
  worker: WebhookWorker,
  mediaWorker: MediaCaptureWorker,
  outbox: OutboundDispatcher,
  settingsService: SettingsService,
) {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const settings = await settingsService.getRuntimeSettings();
      const mode = req.query["hub.mode"];
      const token = req.query["hub.verify_token"];
      const challenge = req.query["hub.challenge"];

      if (
        mode === "subscribe" &&
        settings.metaVerifyToken &&
        token === settings.metaVerifyToken &&
        typeof challenge === "string"
      ) {
        res.status(200).type("text/plain").send(challenge);
        return;
      }

      res.status(403).json({ error: "verification_failed" });
    } catch (error) {
      next(error);
    }
  });

  router.post("/", async (req: RawBodyRequest, res, next) => {
    try {
      const settings = await settingsService.getRuntimeSettings();
      if (
        !settings.metaAppSecret ||
        (!req.rawBody ||
          !verifyMetaSignature(
            req.rawBody,
            req.header("x-hub-signature-256"),
            settings.metaAppSecret,
          ))
      ) {
        throw new AppError("Assinatura do webhook inválida", 401, "INVALID_META_SIGNATURE");
      }

      const body = req.body as MetaWebhookBody;
      const normalizedEvents = normalizeMetaWebhook(body);
      await events.enqueue(normalizedEvents);

      for (const event of normalizedEvents) {
        req.log.info(
          {
            eventId: event.providerEventId,
            eventType: event.eventType,
            channelAccountId: event.igAccountId,
          },
          "Webhook Meta aceito",
        );
      }

      scheduleBackground(
        worker
          .runUntilIdle()
          .then(() => mediaWorker.runUntilIdle())
          .then(() => outbox.runUntilIdle()),
      );
      res.status(200).json({ received: true, events: normalizedEvents.length });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
