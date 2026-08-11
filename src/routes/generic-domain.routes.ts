import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { GenericDomainService } from "../services/generic-domain.service.js";
import { AppError } from "../lib/app-error.js";
import { featureFlags } from "../config/runtime-feature-flags.js";

const uuidSchema = z.uuid();
const jsonObjectSchema = z.record(z.string(), z.unknown());
const fieldTypeSchema = z.enum([
  "text", "number", "boolean", "date", "datetime", "phone", "email", "url",
]);
const fieldDefinitionSchema = z.object({
  key: z.string().trim().toLowerCase().regex(/^[a-z][a-z0-9_]{1,63}$/),
  label: z.string().trim().min(1).max(80),
  type: fieldTypeSchema,
  validation: jsonObjectSchema.default({}),
  isSensitive: z.boolean().default(false),
});
const fieldUpdateSchema = z.object({
  label: z.string().trim().min(1).max(80).optional(),
  isArchived: z.boolean().optional(),
}).refine((value) => value.label !== undefined || value.isArchived !== undefined);
const contactFieldSchema = z.object({ value: z.unknown() });
const tagSchema = z.object({
  name: z.string().trim().min(1).max(60),
  color: z.string().regex(/^#[0-9A-Fa-f]{6}$/).default("#315c49"),
});
const flowSchema = z.object({
  name: z.string().trim().min(1).max(100),
  description: z.string().trim().max(500).optional(),
  graph: jsonObjectSchema,
});
const flowUpdateSchema = z.object({
  expectedRevision: z.number().int().positive(),
  graph: jsonObjectSchema,
});
const publishSchema = z.object({ expectedRevision: z.number().int().positive() });
const duplicateSchema = z.object({ name: z.string().trim().min(1).max(100).optional() });
const rollbackSchema = z.object({ expectedRevision: z.number().int().positive(), sourceVersionId: z.uuid() });
const archiveSchema = z.object({
  expectedRevision: z.number().int().positive(),
  activeExecutionPolicy: z.enum(["continue", "cancel"]),
});
const simulationSchema = z.object({
  values: z.record(z.string(), z.unknown()).default({}),
  inputs: z.array(z.unknown()).max(100).default([]),
  startedAt: z.iso.datetime({ offset: true }).optional(),
});
const templateInstallSchema = z.object({
  version: z.number().int().positive().optional(),
  name: z.string().trim().min(1).max(100).optional(),
});
const communicationSchema = z.object({
  status: z.enum(["granted", "opted_out", "blocked"]),
  source: z.enum(["manual", "consent_capture", "support_resolution"]),
  reason: z.string().trim().min(10).max(500).optional(),
  evidenceRef: z.string().trim().min(1).max(500).optional(),
});
const reentrySchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("once") }),
  z.object({ mode: z.literal("every_event") }),
  z.object({ mode: z.literal("after_duration"), durationSeconds: z.number().int().min(60).max(31_536_000) }),
]);
const campaignSchema = z.object({
  name: z.string().trim().min(1).max(100),
  startsAt: z.iso.datetime().optional(),
  endsAt: z.iso.datetime().optional(),
  reentryPolicy: reentrySchema,
}).refine((value) => !value.startsAt || !value.endsAt || value.endsAt > value.startsAt, {
  message: "endsAt deve ser posterior a startsAt",
});
const campaignStatusSchema = z.object({
  status: z.enum(["draft", "active", "paused", "completed", "archived"]),
});
const triggerSchema = z.object({
  campaignId: z.uuid().optional(),
  flowId: z.uuid(),
  channelAccountId: z.uuid().optional(),
  type: z.string().trim().regex(/^[a-z][a-z0-9_]{2,79}$/),
  config: jsonObjectSchema.default({}),
  priority: z.number().int().min(0).max(10_000).default(100),
  isActive: z.boolean().default(false),
  publishedFlowVersionId: z.uuid().optional(),
});
const enrollmentSchema = z.object({
  contactId: z.uuid(),
  sourceEventId: z.uuid().optional(),
});

function boundedGraph(graph: Record<string, unknown>) {
  if (Buffer.byteLength(JSON.stringify(graph), "utf8") > 256 * 1024) {
    throw new AppError("Grafo excede 256 KB.", 413, "FLOW_GRAPH_TOO_LARGE");
  }
  return graph;
}

function assertBuilderEnabled(workspaceId: string) {
  if (!featureFlags.isEnabled("flowBuilder", workspaceId)) {
    throw new AppError("Builder disponível somente para workspaces piloto.", 403, "FLOW_BUILDER_DISABLED");
  }
}

export function genericDomainRouter(domain: GenericDomainService) {
  const router = Router();

  router.get("/summary", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try {
      const context = getAuthContext(res);
      res.json({ data: await domain.summary(context.membership.workspace.id) });
    } catch (error) { next(error); }
  });

  router.get("/contacts", requireWorkspacePermission("leads.read"), async (req, res, next) => {
    try {
      const limit = z.coerce.number().int().min(1).max(100).default(25).parse(req.query.limit);
      const context = getAuthContext(res);
      res.json({ data: await domain.listContacts(context.membership.workspace.id, limit) });
    } catch (error) { next(error); }
  });

  router.post("/fields", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = fieldDefinitionSchema.parse(req.body);
      const context = getAuthContext(res);
      res.status(201).json({ data: await domain.createFieldDefinition({
        ...input,
        workspaceId: context.membership.workspace.id,
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.patch("/fields/:id", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = fieldUpdateSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await domain.updateFieldDefinition({
        ...input,
        workspaceId: context.membership.workspace.id,
        definitionId: uuidSchema.parse(req.params.id),
      }) });
    } catch (error) { next(error); }
  });

  router.put("/contacts/:contactId/fields/:fieldId", requireWorkspacePermission("contacts.manage"), async (req, res, next) => {
    try {
      const { value } = contactFieldSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await domain.setContactField({
        workspaceId: context.membership.workspace.id,
        contactId: uuidSchema.parse(req.params.contactId),
        definitionId: uuidSchema.parse(req.params.fieldId),
        value,
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/tags", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = tagSchema.parse(req.body);
      const context = getAuthContext(res);
      res.status(201).json({ data: await domain.createTag({
        ...input, workspaceId: context.membership.workspace.id, actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/contacts/:contactId/tags/:tagId", requireWorkspacePermission("contacts.manage"), async (req, res, next) => {
    try {
      const context = getAuthContext(res);
      res.status(201).json({ data: await domain.applyTag({
        workspaceId: context.membership.workspace.id,
        contactId: uuidSchema.parse(req.params.contactId),
        tagId: uuidSchema.parse(req.params.tagId),
        actorId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.delete("/tags/:tagId", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const context = getAuthContext(res);
      res.json({ data: await domain.archiveTag(
        context.membership.workspace.id,
        uuidSchema.parse(req.params.tagId),
      ) });
    } catch (error) { next(error); }
  });

  router.post("/flows", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = flowSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.status(201).json({ data: await domain.createFlow({
        ...input,
        graph: boundedGraph(input.graph),
        workspaceId: context.membership.workspace.id,
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.get("/flows", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try {
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.listFlows(context.membership.workspace.id) });
    } catch (error) { next(error); }
  });

  router.get("/flows/catalog", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try {
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.builderCatalog(context.membership.workspace.id) });
    } catch (error) { next(error); }
  });

  router.get("/flows/templates", requireWorkspacePermission("settings.read"), async (_req, res, next) => {
    try {
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: domain.listTemplates() });
    } catch (error) { next(error); }
  });

  router.post("/flows/templates/:key/install", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = templateInstallSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.status(201).json({ data: await domain.installTemplate({
        ...input, key: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/).parse(req.params.key),
        workspaceId: context.membership.workspace.id, actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.get("/flows/:id", requireWorkspacePermission("settings.read"), async (req, res, next) => {
    try {
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.getFlow(
        context.membership.workspace.id,
        uuidSchema.parse(req.params.id),
      ) });
    } catch (error) { next(error); }
  });

  router.get("/flows/:id/versions", requireWorkspacePermission("settings.read"), async (req, res, next) => {
    try {
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.listFlowHistory(context.membership.workspace.id, uuidSchema.parse(req.params.id)) });
    } catch (error) { next(error); }
  });

  router.post("/flows/:id/duplicate", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = duplicateSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.status(201).json({ data: await domain.duplicateFlow({
        ...input, workspaceId: context.membership.workspace.id,
        flowId: uuidSchema.parse(req.params.id), actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/flows/:id/rollback", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = rollbackSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.rollbackFlow({
        ...input, workspaceId: context.membership.workspace.id,
        flowId: uuidSchema.parse(req.params.id), actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/flows/:id/archive", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = archiveSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.archiveFlow({
        ...input, workspaceId: context.membership.workspace.id,
        flowId: uuidSchema.parse(req.params.id), actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/flows/:id/simulations", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = simulationSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.simulate(context.membership.workspace.id, uuidSchema.parse(req.params.id), input) });
    } catch (error) { next(error); }
  });

  router.put("/flows/:id/draft", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = flowUpdateSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.updateFlow({
        ...input,
        graph: boundedGraph(input.graph),
        workspaceId: context.membership.workspace.id,
        flowId: uuidSchema.parse(req.params.id),
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/flows/:id/publish", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const input = publishSchema.parse(req.body);
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.status(201).json({ data: await domain.publishFlow({
        ...input,
        workspaceId: context.membership.workspace.id,
        flowId: uuidSchema.parse(req.params.id),
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/flows/:id/validate", requireWorkspacePermission("domain.define"), async (req, res, next) => {
    try {
      const context = getAuthContext(res);
      assertBuilderEnabled(context.membership.workspace.id);
      res.json({ data: await domain.validateFlow(
        context.membership.workspace.id,
        uuidSchema.parse(req.params.id),
      ) });
    } catch (error) { next(error); }
  });

  router.post("/campaigns", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try {
      const input = campaignSchema.parse(req.body);
      const context = getAuthContext(res);
      res.status(201).json({ data: await domain.createCampaign({
        ...input,
        workspaceId: context.membership.workspace.id,
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  router.patch("/campaigns/:id/status", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try {
      const { status } = campaignStatusSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await domain.updateCampaignStatus(
        context.membership.workspace.id,
        uuidSchema.parse(req.params.id),
        status,
      ) });
    } catch (error) { next(error); }
  });

  router.post("/triggers", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try {
      const input = triggerSchema.parse(req.body);
      const context = getAuthContext(res);
      res.status(201).json({ data: await domain.createTrigger({
        ...input,
        workspaceId: context.membership.workspace.id,
      }) });
    } catch (error) { next(error); }
  });

  router.post("/campaigns/:id/enrollments", requireWorkspacePermission("campaigns.manage"), async (req, res, next) => {
    try {
      const input = enrollmentSchema.parse(req.body);
      const context = getAuthContext(res);
      res.status(201).json({ data: await domain.enrollContact(
        context.membership.workspace.id,
        uuidSchema.parse(req.params.id),
        input.contactId,
        input.sourceEventId,
      ) });
    } catch (error) { next(error); }
  });

  router.post("/contacts/:id/communication", requireWorkspacePermission("contacts.manage"), async (req, res, next) => {
    try {
      const input = communicationSchema.parse(req.body);
      const context = getAuthContext(res);
      res.json({ data: await domain.setCommunicationStatus({
        ...input,
        workspaceId: context.membership.workspace.id,
        contactId: uuidSchema.parse(req.params.id),
        actorUserId: context.userId,
      }) });
    } catch (error) { next(error); }
  });

  return router;
}
