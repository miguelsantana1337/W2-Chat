import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { IntegrationCredentialRepository } from "../repositories/integration-credential.repository.js";

const credentialSchema = z.object({
  name: z.string().trim().min(1).max(80),
  headers: z.record(z.string(), z.string().min(1).max(2_000)).refine((value) => Object.keys(value).length > 0),
});

export function integrationCredentialRouter(credentials: IntegrationCredentialRepository) {
  const router = Router();
  router.get("/", requireWorkspacePermission("settings.manage"), async (_req, res, next) => {
    try {
      const context = getAuthContext(res);
      res.json({ data: await credentials.list(context.membership.workspace.id) });
    } catch (error) { next(error); }
  });
  router.put("/", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try {
      const input = credentialSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await credentials.upsert({
        ...input,
        workspaceId: context.membership.workspace.id,
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });
  return router;
}
