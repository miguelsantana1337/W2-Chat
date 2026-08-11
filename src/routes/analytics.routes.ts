import { randomUUID } from "node:crypto";
import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { AnalyticsService } from "../services/analytics.service.js";
import { OPERATIONAL_RUNBOOKS } from "../operations/runbooks.js";

const date = z.iso.date();
const range = z.object({ from: date, to: date, campaignId: z.uuid().optional(), flowId: z.uuid().optional(), flowVersionId: z.uuid().optional() });

export function analyticsRouter(analytics: AnalyticsService) {
  const router = Router();
  router.get("/runbooks/:key", requireWorkspacePermission("operations.read"), (req, res, next) => {
    try { const key = z.enum(Object.keys(OPERATIONAL_RUNBOOKS) as [keyof typeof OPERATIONAL_RUNBOOKS, ...(keyof typeof OPERATIONAL_RUNBOOKS)[]]).parse(req.params.key);
      res.json({ data: { key, ...OPERATIONAL_RUNBOOKS[key] } }); }
    catch (error) { next(error); }
  });
  router.get("/definitions", requireWorkspacePermission("leads.read"), async (_req, res, next) => {
    try { res.json({ data: await analytics.definitions() }); } catch (error) { next(error); }
  });
  router.get("/funnel", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await analytics.dashboard(context.membership.workspace.id, range.parse(req.query)) }); }
    catch (error) { next(error); }
  });
  router.get("/usage", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); const query = range.pick({ from: true, to: true }).parse(req.query);
      res.json({ data: await analytics.usage(context.membership.workspace.id, `${query.from}T00:00:00.000Z`, `${query.to}T23:59:59.999Z`) }); }
    catch (error) { next(error); }
  });
  router.get("/alerts", requireWorkspacePermission("operations.read"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await analytics.alerts(context.membership.workspace.id) }); }
    catch (error) { next(error); }
  });
  router.post("/refresh", requireWorkspacePermission("operations.replay"), async (req, res, next) => {
    try { const context = getAuthContext(res); const input = range.pick({ from: true, to: true }).extend({ reason: z.string().trim().min(10).max(500), confirm: z.literal(true), requestKey: z.string().min(8).max(100).default(randomUUID()) }).parse(req.body);
      res.status(202).json({ data: await analytics.refresh({ ...input, workspaceId: context.membership.workspace.id, actorUserId: context.userId }) }); }
    catch (error) { next(error); }
  });
  router.post("/alerts/:id/transition", requireWorkspacePermission("operations.replay"), async (req, res, next) => {
    try { const context = getAuthContext(res); const input = z.object({ action: z.enum(["acknowledge","resolve"]), reason: z.string().trim().min(10).max(500), confirm: z.literal(true) }).parse(req.body);
      res.json({ data: await analytics.transitionAlert({ ...input, alertId: z.uuid().parse(req.params.id), workspaceId: context.membership.workspace.id, actorUserId: context.userId }) }); }
    catch (error) { next(error); }
  });
  return router;
}
