import { Router } from "express";
import { z } from "zod";

import type { ContactSearchFilters } from "../repositories/crm.repository.js";
import type { CrmService } from "../services/crm.service.js";
import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";

const uuid = z.uuid();
const sharedFilterFields = {
  search: z.string().trim().max(120).optional(), status: z.enum(["active", "opted_out", "blocked", "anonymized"]).optional(),
  tagId: z.uuid().optional(), campaignId: z.uuid().optional(), fieldKey: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/).optional(),
  fieldValue: z.unknown().optional(), from: z.iso.datetime({ offset: true }).optional(), to: z.iso.datetime({ offset: true }).optional(),
};
const filtersSchema = z.object({
  ...sharedFilterFields,
  cursorAt: z.iso.datetime({ offset: true }).optional(), cursorId: z.uuid().optional(), limit: z.coerce.number().int().min(1).max(100).default(25),
}).refine((value) => (value.cursorAt && value.cursorId) || (!value.cursorAt && !value.cursorId), { message: "Cursor incompleto" });
const timelineSchema = z.object({
  cursorAt: z.iso.datetime({ offset: true }).optional(), cursorId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
}).refine((value) => (value.cursorAt && value.cursorId) || (!value.cursorAt && !value.cursorId));
const segmentSchema = z.object({ name: z.string().trim().min(1).max(100), expression: z.record(z.string(), z.unknown()) });
const importMapping = z.record(z.string().min(1), z.enum(["display_name", "email", "phone", "external_id", "ignore"]));
const importSchema = z.object({
  csv: z.string().min(1), mapping: importMapping, dedupeRule: z.enum(["email", "phone", "external_id"]),
});
const importConfirmSchema = importSchema.extend({ idempotencyKey: z.string().trim().min(8).max(200) });
const exportSchema = z.object({ idempotencyKey: z.string().trim().min(8).max(200), filters: z.object(sharedFilterFields) });

export function crmRouter(crm: CrmService) {
  const router = Router();

  router.get("/contacts", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try {
      const filters = filtersSchema.parse(req.query);
      const context = getAuthContext(res);
      const canViewSensitive = context.membership.role !== "viewer";
      res.json({ data: await crm.search(context.membership.workspace.id, filters as ContactSearchFilters, canViewSensitive) });
    } catch (error) { next(error); }
  });

  router.get("/contacts/:id", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try {
      const context = getAuthContext(res);
      res.json({ data: await crm.detail(context.membership.workspace.id, uuid.parse(req.params.id), context.membership.role !== "viewer") });
    } catch (error) { next(error); }
  });

  router.get("/contacts/:id/timeline", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try {
      const input = timelineSchema.parse(req.query);
      const context = getAuthContext(res);
      res.json({ data: await crm.timeline(context.membership.workspace.id, uuid.parse(req.params.id), input.cursorAt, input.cursorId, input.limit) });
    } catch (error) { next(error); }
  });

  router.put("/contacts/:contactId/fields/:fieldId", requireWorkspacePermission("contacts.manage"), async (req, res, next) => {
    try {
      const { value } = z.object({ value: z.unknown() }).parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await crm.setField({ workspaceId: context.membership.workspace.id,
        contactId: uuid.parse(req.params.contactId), definitionId: uuid.parse(req.params.fieldId), value, actorUserId: context.userId }) });
    } catch (error) { next(error); }
  });

  router.post("/contacts/:contactId/tags/:tagId", requireWorkspacePermission("contacts.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.status(201).json({ data: await crm.applyTag({
      workspaceId: context.membership.workspace.id, contactId: uuid.parse(req.params.contactId),
      tagId: uuid.parse(req.params.tagId), actorId: context.userId,
    }) }); } catch (error) { next(error); }
  });

  router.delete("/contacts/:contactId/tags/:tagId", requireWorkspacePermission("contacts.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.removeTag(
      context.membership.workspace.id, uuid.parse(req.params.contactId), uuid.parse(req.params.tagId),
    ) }); } catch (error) { next(error); }
  });

  router.get("/segments", requireWorkspacePermission("leads.read"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.segments(context.membership.workspace.id) }); }
    catch (error) { next(error); }
  });
  router.post("/segments", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const input = segmentSchema.parse(req.body); const context = getAuthContext(res); res.status(201).json({ data: await crm.createSegment({
      ...input, workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.post("/segments/:id/duplicate", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const { name } = z.object({ name: z.string().trim().min(1).max(100) }).parse(req.body); const context = getAuthContext(res); res.status(201).json({ data: await crm.duplicateSegment({
      name, segmentId: uuid.parse(req.params.id), workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.delete("/segments/:id", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.archiveSegment(context.membership.workspace.id, uuid.parse(req.params.id)) }); }
    catch (error) { next(error); }
  });

  router.post("/imports/preview", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.previewImport({ ...importSchema.parse(req.body), workspaceId: context.membership.workspace.id }) }); } catch (error) { next(error); }
  });
  router.post("/imports", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const input = importConfirmSchema.parse(req.body); const context = getAuthContext(res); res.status(202).json({ data: await crm.confirmImport({
      ...input, workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.get("/imports", requireWorkspacePermission("settings.manage"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.imports(context.membership.workspace.id) }); } catch (error) { next(error); }
  });

  router.post("/exports", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const input = exportSchema.parse(req.body); const context = getAuthContext(res); res.status(202).json({ data: await crm.requestExport({
      ...input, filters: input.filters as ContactSearchFilters, workspaceId: context.membership.workspace.id, actorUserId: context.userId,
    }) }); } catch (error) { next(error); }
  });
  router.get("/exports", requireWorkspacePermission("settings.manage"), async (_req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.exports(context.membership.workspace.id) }); } catch (error) { next(error); }
  });
  router.get("/exports/:id/download", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try { const context = getAuthContext(res); res.json({ data: await crm.exportDownload(context.membership.workspace.id, uuid.parse(req.params.id)) }); }
    catch (error) { next(error); }
  });

  return router;
}
