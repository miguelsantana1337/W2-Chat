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
import type { MetaChannelService } from "../services/meta-channel.service.js";

export interface RawBodyRequest extends Request {
  rawBody?: Buffer;
}

export function metaWebhookRouter(
  events: WebhookRepository,
  worker: WebhookWorker,
  mediaWorker: MediaCaptureWorker,
  outbox: OutboundDispatcher,
  settingsService: SettingsService,
  metaChannels: MetaChannelService,
) {
  const router = Router();

  router.get("/", async (req, res, next) => {
    try {
      const verification = await settingsService.getWebhookVerification();
      const mode = req.query["hub.mode"];
      const token = req.query["hub.verify_token"];
      const challenge = req.query["hub.challenge"];

      if (
        mode === "subscribe" &&
        typeof token === "string" &&
        verification.verifyTokens.includes(token) &&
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
      const verification = await settingsService.getWebhookVerification();
      if (
        verification.appSecrets.length === 0 ||
        (!req.rawBody ||
          !verification.appSecrets.some((secret) =>
            verifyMetaSignature(req.rawBody!, req.header("x-hub-signature-256"), secret),
          ))
      ) {
        throw new AppError("Assinatura do webhook inválida", 401, "INVALID_META_SIGNATURE");
      }

      const body = req.body as MetaWebhookBody;
      const normalizedEvents = normalizeMetaWebhook(body);
      const routedEvents = [];
      const unroutedEvents = [];
      for (const event of normalizedEvents) {
        const workspaceId = event.igAccountId
          ? await metaChannels.findWorkspaceIdByExternalAccount(event.igAccountId)
            ?? await settingsService.findWorkspaceIdByInstagramAccount(event.igAccountId)
          : null;
        if (!workspaceId) {
          unroutedEvents.push({
            providerEventId: event.providerEventId,
            igAccountId: event.igAccountId,
            eventType: event.eventType,
            payloadVersion: event.payloadVersion,
            receivedAt: event.receivedAt,
          });
          req.log.warn(
            { eventId: event.providerEventId, channelAccountId: event.igAccountId },
            "Webhook Meta válido ignorado porque a conta não está vinculada",
          );
          continue;
        }
        routedEvents.push({ ...event, workspaceId });
      }
      await metaChannels.recordUnrouted(unroutedEvents);
      await events.enqueue(routedEvents);

      for (const event of routedEvents) {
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
      res.status(200).json({
        received: true,
        events: routedEvents.length,
        unrouted: unroutedEvents.length,
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
