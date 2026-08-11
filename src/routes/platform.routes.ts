import { Router } from "express";
import { z } from "zod";

import { getPlatformIdentity, requirePlatformRoles } from "../middleware/platform-auth.js";
import type { PlatformRepository } from "../repositories/platform.repository.js";

const uuidSchema = z.uuid();
const grantSchema = z.object({
  reason: z.string().trim().min(10).max(500),
  durationMinutes: z.number().int().min(5).max(480).default(60),
});
const betaSchema = z.object({
  status: z.enum(["enabled", "revoked", "graduated"]), operationalOwnerUserId: z.uuid(),
  allowedData: z.array(z.string().trim().min(1).max(80)).max(30), supportChannel: z.string().trim().min(3).max(300),
  onboardingChecklist: z.record(z.string(), z.boolean()),
});

export function platformRouter(platform: PlatformRepository) {
  const router = Router();

  router.get("/session", (_req, res) => {
    res.json({ data: getPlatformIdentity(res) });
  });

  router.get("/workspaces", async (_req, res, next) => {
    try {
      res.json({ data: await platform.listWorkspaces() });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/workspaces/:id/support-access",
    requirePlatformRoles("super_admin", "support"),
    async (req, res, next) => {
      try {
        const workspaceId = uuidSchema.parse(req.params.id);
        const input = grantSchema.parse(req.body);
        const identity = getPlatformIdentity(res);
        const grant = await platform.grantSupportAccess({
          actorUserId: identity.userId,
          workspaceId,
          reason: input.reason,
          expiresAt: new Date(Date.now() + input.durationMinutes * 60_000).toISOString(),
          requestId: String(req.id),
        });
        res.status(201).json({ data: grant });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/workspaces/:id/diagnostics",
    requirePlatformRoles("super_admin", "support"),
    async (req, res, next) => {
    try {
      const workspaceId = uuidSchema.parse(req.params.id);
      const grantId = uuidSchema.parse(req.query.grantId);
      const identity = getPlatformIdentity(res);
      const data = await platform.getWorkspaceDiagnostics({
        actorUserId: identity.userId,
        workspaceId,
        grantId,
        requestId: String(req.id),
      });
      res.json({ data });
    } catch (error) {
      next(error);
    }
    },
  );

  router.put("/workspaces/:id/beta", requirePlatformRoles("super_admin"), async (req, res, next) => {
    try { const input = betaSchema.parse(req.body); const identity = getPlatformIdentity(res); res.json({ data: await platform.configureBeta({
      ...input, workspaceId: uuidSchema.parse(req.params.id), actorUserId: identity.userId,
    }) }); } catch (error) { next(error); }
  });

  router.get("/workspaces/:id/executions/:executionId", requirePlatformRoles("super_admin", "support"), async (req, res, next) => {
    try { const identity = getPlatformIdentity(res); res.json({ data: await platform.findExecutionByCorrelation({
      actorUserId: identity.userId, workspaceId: uuidSchema.parse(req.params.id),
      executionId: uuidSchema.parse(req.params.executionId), grantId: uuidSchema.parse(req.query.grantId),
    }) }); } catch (error) { next(error); }
  });

  return router;
}
