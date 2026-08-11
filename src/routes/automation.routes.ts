import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { AutomationService } from "../services/automation.service.js";

const uuid = z.uuid();
const triggerSchema = z.object({
  campaignId: z.uuid().optional(), flowId: z.uuid(), channelAccountId: z.uuid(),
  type: z.enum(["comment_keyword", "dm_keyword", "dm_catch_all", "postback"]),
  config: z.record(z.string(), z.unknown()), priority: z.number().int().min(0).max(10_000).default(100),
});
const triggerUpdateSchema = triggerSchema.partial().refine((value) => Object.keys(value).length > 0);
const reentrySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("once") }), z.object({ mode: z.literal("every_event") }),
  z.object({ mode: z.literal("after_duration"), durationSeconds: z.number().int().min(60).max(31_536_000) }),
]);
const campaignSchema = z.object({ name: z.string().trim().min(1).max(100), startsAt: z.iso.datetime({ offset: true }).optional(),
  endsAt: z.iso.datetime({ offset: true }).optional(), reentryPolicy: reentrySchema });

export function automationRouter(automation: AutomationService) {
  const router = Router();
  router.get("/overview", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await automation.overview(context.membership.workspace.id) }); }
    catch (error) { next(error); }
  });
  router.get("/capabilities", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await automation.capabilities(context.membership.workspace.id) }); }
    catch (error) { next(error); }
  });
  router.get("/triggers", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await automation.listTriggers(context.membership.workspace.id) }); }
    catch (error) { next(error); }
  });
  router.post("/triggers/preview", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const input = z.object({ type: triggerSchema.shape.type, config: triggerSchema.shape.config,
      examples: z.array(z.string().max(500)).max(20) }).parse(req.body); res.json({ data: automation.previewTrigger(input.type, input.config, input.examples) }); }
    catch (error) { next(error); }
  });
  router.post("/triggers", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const input = triggerSchema.parse(req.body); const context = getAuthContext(res); res.status(201).json({ data: await automation.createTrigger({
      ...input, workspaceId: context.membership.workspace.id, isActive: false,
    }) }); } catch (error) { next(error); }
  });
  router.patch("/triggers/:id", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const input = triggerUpdateSchema.parse(req.body); const context = getAuthContext(res); res.json({ data: await automation.updateTrigger({
      ...input, workspaceId: context.membership.workspace.id, triggerId: uuid.parse(req.params.id),
    }) }); } catch (error) { next(error); }
  });
  router.post("/triggers/:id/publish", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.status(201).json({ data: await automation.publishTrigger(
      context.membership.workspace.id, uuid.parse(req.params.id), context.userId,
    ) }); } catch (error) { next(error); }
  });

  router.get("/campaigns", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await automation.campaigns(context.membership.workspace.id) }); }
    catch (error) { next(error); }
  });
  router.post("/campaigns", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const input = campaignSchema.parse(req.body); const context = getAuthContext(res); res.status(201).json({ data: await automation.createCampaign({
      ...input, workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.post("/campaigns/:id/activate", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.status(201).json({ data: await automation.activateCampaign(
      context.membership.workspace.id, uuid.parse(req.params.id), context.userId,
    ) }); } catch (error) { next(error); }
  });
  router.post("/campaigns/:id/transition", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const { target } = z.object({ target: z.enum(["active","paused","completed","archived"]) }).parse(req.body); const context = getAuthContext(res); res.json({ data: await automation.transitionCampaign(
      context.membership.workspace.id, uuid.parse(req.params.id), target, context.userId,
    ) }); } catch (error) { next(error); }
  });
  router.get("/executions/:id", requireWorkspacePermission("operations.read"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await automation.executionDetail(context.membership.workspace.id, uuid.parse(req.params.id)) }); }
    catch (error) { next(error); }
  });
  router.post("/beta/feedback", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try {
      const input = z.object({ kind: z.enum(["feedback","incident"]), severity: z.enum(["low","medium","high","critical"]),
        title: z.string().trim().min(1).max(160), description: z.string().trim().min(1).max(4000), productVersion: z.string().min(1).max(80) }).parse(req.body);
      const context = getAuthContext(res); res.status(201).json({ data: await automation.reportFeedback({ ...input,
        workspaceId: context.membership.workspace.id, actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });
  return router;
}
