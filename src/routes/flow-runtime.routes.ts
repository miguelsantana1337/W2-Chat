import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { FlowEngineService } from "../services/flow-engine.service.js";

const uuid = z.uuid();
const testStartSchema = z.object({
  flowVersionId: uuid,
  contactId: uuid,
  channelAccountId: uuid,
  campaignId: uuid.optional(),
  enrollmentId: uuid.optional(),
  idempotencyKey: z.string().trim().min(8).max(200),
  initialState: z.record(z.string(), z.unknown()).default({}),
});
const testInputSchema = z.object({
  sourceEventId: uuid,
  value: z.unknown(),
});

export function flowRuntimeRouter(engine: FlowEngineService) {
  const router = Router();

  router.post("/test", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = testStartSchema.parse(req.body);
      const context = getAuthContext(res);
      res.status(201).json({ data: await engine.start({
        ...input,
        workspaceId: context.membership.workspace.id,
        isTest: true,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/:id/resume", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const executionId = uuid.parse(req.params.id);
      const context = getAuthContext(res);
      const events = await engine.listEvents(context.membership.workspace.id, executionId);
      res.json({ data: await engine.resume(executionId, `manual:${events.length + 1}`) });
    } catch (error) { next(error); }
  });

  router.post("/:id/test-input", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = testInputSchema.parse(req.body);
      const executionId = uuid.parse(req.params.id);
      const context = getAuthContext(res);
      await engine.listEvents(context.membership.workspace.id, executionId);
      res.json({ data: await engine.acceptTestInput(executionId, input.sourceEventId, input.value) });
    } catch (error) { next(error); }
  });

  router.get("/:id/events", requireWorkspacePermission("settings.read"), async (req, res, next) => {
    try {
      const executionId = uuid.parse(req.params.id);
      const context = getAuthContext(res);
      res.json({ data: await engine.listEvents(context.membership.workspace.id, executionId) });
    } catch (error) { next(error); }
  });

  return router;
}
