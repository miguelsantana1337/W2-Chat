import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { FlowEngineService } from "../services/flow-engine.service.js";
import { featureFlags } from "../config/runtime-feature-flags.js";
import { AppError } from "../lib/app-error.js";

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
const commandSchema = z.object({ commandId: z.string().trim().min(8).max(200) });

export function flowRuntimeRouter(engine: FlowEngineService) {
  const router = Router();

  router.use((_req, res, next) => {
    const context = getAuthContext(res);
    if (!featureFlags.isEnabled("flowRuntime", context.membership.workspace.id)) {
      next(new AppError("Motor disponível somente para workspaces piloto.", 403, "FLOW_RUNTIME_DISABLED"));
      return;
    }
    next();
  });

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

  router.post("/:id/handoff/resume", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try {
      const { commandId } = commandSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await engine.resumeHandoff(
        context.membership.workspace.id,
        uuid.parse(req.params.id),
        context.userId,
        commandId,
      ) });
    } catch (error) { next(error); }
  });

  router.post("/:id/cancel", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try {
      const { commandId } = commandSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await engine.cancel(
        context.membership.workspace.id,
        uuid.parse(req.params.id),
        context.userId,
        commandId,
      ) });
    } catch (error) { next(error); }
  });

  return router;
}
