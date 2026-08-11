import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { InboxFilters } from "../repositories/inbox.repository.js";
import type { InboxService } from "../services/inbox.service.js";

const uuid = z.uuid();
const listSchema = z.object({
  status: z.enum(["open", "pending", "closed", "blocked"]).optional(),
  unassigned: z.stringbool().optional(), assignedTo: z.uuid().optional(), tagId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
  cursorAt: z.iso.datetime({ offset: true }).optional(), cursorId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
}).refine((value) => (value.cursorAt && value.cursorId) || (!value.cursorAt && !value.cursorId));
const transcriptSchema = z.object({ cursorAt: z.iso.datetime({ offset: true }).optional(), cursorId: z.string().optional(), limit: z.coerce.number().int().min(1).max(100).default(40) });
const commandId = z.string().trim().min(8).max(200);
const controlSchema = z.object({
  expectedRevision: z.number().int().positive(), commandId,
  status: z.enum(["open", "pending", "closed", "blocked"]).optional(),
  assignedTo: z.uuid().nullable().optional(),
}).refine((value) => value.status !== undefined || value.assignedTo !== undefined);
const replySchema = z.object({ body: z.string().min(1).max(2_000), commandId });
const resumeSchema = z.object({ expectedRevision: z.number().int().positive(), commandId,
  action: z.enum(["continue", "end", "start_flow"]), executionId: z.uuid().optional(), flowId: z.uuid().optional() });
const quickReplySchema = z.object({ name: z.string().trim().min(1).max(80), shortcut: z.string().regex(/^\/[a-z0-9_-]{2,30}$/),
  body: z.string().min(1).max(2_000), sortOrder: z.number().int().min(0).max(10_000).default(100) });

export function inboxRouter(inbox: InboxService) {
  const router = Router();

  router.get("/conversations", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try { const filters = listSchema.parse(req.query); const context = getAuthContext(res); res.json({ data: await inbox.list(
      context.membership.workspace.id, context.userId, filters as InboxFilters,
    ) }); } catch (error) { next(error); }
  });
  router.get("/conversations/:id", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await inbox.get(context.membership.workspace.id, uuid.parse(req.params.id)) }); }
    catch (error) { next(error); }
  });
  router.get("/conversations/:id/transcript", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try { const input = transcriptSchema.parse(req.query); const context = getAuthContext(res); res.json({ data: await inbox.transcript(
      context.membership.workspace.id, uuid.parse(req.params.id), input.cursorAt, input.cursorId, input.limit,
    ) }); } catch (error) { next(error); }
  });
  router.post("/conversations/:id/read", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try { const context = getAuthContext(res); await inbox.markRead(context.membership.workspace.id, uuid.parse(req.params.id), context.userId); res.status(204).end(); }
    catch (error) { next(error); }
  });
  router.patch("/conversations/:id", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try { const input = controlSchema.parse(req.body); const context = getAuthContext(res); res.json({ data: await inbox.control({
      ...input, assignmentProvided: input.assignedTo !== undefined,
      workspaceId: context.membership.workspace.id, conversationId: uuid.parse(req.params.id), actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.post("/conversations/:id/take", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try { const input = z.object({ expectedRevision: z.number().int().positive(), commandId }).parse(req.body); const context = getAuthContext(res); res.json({ data: await inbox.take({
      ...input, workspaceId: context.membership.workspace.id, conversationId: uuid.parse(req.params.id), actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.post("/conversations/:id/notes", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try { const { body } = z.object({ body: z.string().trim().min(1).max(4_000) }).parse(req.body); const context = getAuthContext(res); res.status(201).json({ data: await inbox.addNote({
      body, workspaceId: context.membership.workspace.id, conversationId: uuid.parse(req.params.id), actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.get("/conversations/:id/policy", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await inbox.policyDecision(context.membership.workspace.id, uuid.parse(req.params.id)) }); }
    catch (error) { next(error); }
  });
  router.post("/conversations/:id/replies", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try { const input = replySchema.parse(req.body); const context = getAuthContext(res); res.status(202).json({ data: await inbox.send({
      ...input, workspaceId: context.membership.workspace.id, conversationId: uuid.parse(req.params.id), actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.post("/conversations/:id/automation/resume", requireWorkspacePermission("leads.manage"), async (req, res, next) => {
    try { const input = resumeSchema.parse(req.body); const context = getAuthContext(res); res.json({ data: await inbox.resumeAutomation({
      ...input, workspaceId: context.membership.workspace.id, conversationId: uuid.parse(req.params.id), actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });

  router.get("/quick-replies", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await inbox.quickReplies(context.membership.workspace.id, req.query.archived === "true") }); }
    catch (error) { next(error); }
  });
  router.post("/quick-replies", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const input = quickReplySchema.parse(req.body); const context = getAuthContext(res); res.status(201).json({ data: await inbox.createQuickReply({
      ...input, workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.patch("/quick-replies/:id", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const input = quickReplySchema.partial().extend({ archived: z.boolean().optional() }).parse(req.body); const context = getAuthContext(res); res.json({ data: await inbox.updateQuickReply({
      ...input, replyId: uuid.parse(req.params.id), workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  return router;
}
