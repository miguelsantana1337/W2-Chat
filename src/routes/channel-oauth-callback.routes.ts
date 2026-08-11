import { Router } from "express";
import { z } from "zod";

import type { AuthService } from "../services/auth.service.js";
import type { MetaChannelService } from "../services/meta-channel.service.js";

const callbackSchema = z.object({
  state: z.string().min(20).max(8_000),
  code: z.string().min(1).max(8_000).optional(),
  error: z.string().trim().min(1).max(200).optional(),
});

function destination(status: string, sessionId?: string) {
  const query = new URLSearchParams({ meta_status: status });
  if (sessionId) query.set("meta_oauth", sessionId);
  return `/?${query.toString()}#settings`;
}

export function channelOAuthCallbackRouter(
  auth: AuthService,
  metaChannels: MetaChannelService,
) {
  const router = Router();

  router.get("/instagram/oauth/callback", async (req, res) => {
    try {
      const identity = await auth.resolveRequest(req, res);
      if (!identity) {
        res.redirect(303, destination("session_expired"));
        return;
      }
      const input = callbackSchema.parse(req.query);
      const result = await metaChannels.handleOAuthCallback({
        userId: identity.userId,
        state: input.state,
        code: input.code,
        providerError: input.error,
      });
      res.redirect(
        303,
        destination(result.status, "sessionId" in result ? result.sessionId : undefined),
      );
    } catch {
      // Never leave the provider code or signed state in the final browser URL.
      res.redirect(303, destination("failed"));
    }
  });

  return router;
}
