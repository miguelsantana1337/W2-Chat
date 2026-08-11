import { Router } from "express";
import { z } from "zod";

import { LEAD_STATUSES } from "../types/domain.js";
import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { LeadRepository } from "../repositories/lead.repository.js";
import type { SettingsService } from "../services/settings.service.js";
import type { MetaClient } from "../services/meta-client.js";
import { featureFlags } from "../config/runtime-feature-flags.js";
import type { MediaCaptureRepository } from "../repositories/media-capture.repository.js";
import type {
  OperationFailureKind,
  OperationsRepository,
} from "../repositories/operations.repository.js";

const listSchema = z.object({
  status: z.enum(LEAD_STATUSES).optional(),
  search: z.string().trim().min(1).max(100).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

const statusSchema = z.object({
  status: z.enum(LEAD_STATUSES),
  note: z.string().trim().max(500).optional(),
  changedBy: z.string().trim().min(1).max(100).optional(),
});

const uuidSchema = z.uuid();
const workspaceDiagnosticSchema = z.object({
  workspaceId: z.string().trim().min(1).max(128).optional(),
});
const operationKindSchema = z.enum(["webhook", "outbox", "media"]);
const operationListSchema = z.object({
  kind: z.enum(["all", "webhook", "outbox", "media"]).default("all"),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
const replaySchema = z.object({
  reason: z.string().trim().min(10).max(500),
  confirm: z.literal(true),
  forceUnknownDelivery: z.boolean().default(false),
});

const optionalUrl = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.url().optional(),
);

const optionalValue = z.preprocess(
  (value) => (value === "" ? undefined : value),
  z.string().trim().min(1).optional(),
);

const messageField = z.string().trim().min(2).max(1_000);
const settingsSchema = z.object({
  workspaceName: z.string().trim().min(2).max(80),
  publicBaseUrl: optionalUrl,
  metaGraphBaseUrl: z.enum([
    "https://graph.instagram.com",
    "https://graph.facebook.com",
  ]),
  metaApiVersion: z.string().regex(/^v\d+\.\d+$/),
  metaIgAccountId: optionalValue,
  metaAccessToken: optionalValue,
  metaAppSecret: optionalValue,
  metaVerifyToken: optionalValue,
  giveawayKeyword: z.string().trim().min(1).max(40),
  requiredInstagramProfiles: z.array(z.string().trim().min(1).max(100)).max(30),
  welcomeMessage: messageField,
  askWhatsappMessage: messageField,
  askCityMessage: messageField,
  askNeighborhoodMessage: messageField,
  askGiftRecipientMessage: messageField,
  finalInstructions: messageField,
  proofReminderMessage: messageField,
  proofReceivedMessage: messageField,
  alreadyReceivedMessage: messageField,
});

export function internalRouter(
  leads: LeadRepository,
  settings: SettingsService,
  meta: MetaClient,
  media: MediaCaptureRepository,
  operations: OperationsRepository,
) {
  const router = Router();

  router.get("/leads", async (req, res, next) => {
    try {
      const query = listSchema.parse(req.query);
      const { workspace } = getAuthContext(res).membership;
      const result = await leads.listLeads(workspace.id, query);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/stats", async (_req, res, next) => {
    try {
      const { workspace } = getAuthContext(res).membership;
      const data = await leads.getDashboardStats(workspace.id);
      res.json({ data });
    } catch (error) {
      next(error);
    }
  });

  router.get("/diagnostics/feature-flags", (req, res, next) => {
    try {
      const { workspaceId } = workspaceDiagnosticSchema.parse(req.query);
      res.json({ data: featureFlags.diagnostics(workspaceId) });
    } catch (error) {
      next(error);
    }
  });

  router.get(
    "/operations/dead-letters",
    requireWorkspacePermission("operations.read"),
    async (req, res, next) => {
    try {
      const { kind, limit } = operationListSchema.parse(req.query);
      const { workspace } = getAuthContext(res).membership;
      res.json({ data: await operations.listFailures(workspace.id, kind, limit) });
    } catch (error) {
      next(error);
    }
    },
  );

  router.get(
    "/operations/health",
    requireWorkspacePermission("operations.read"),
    async (_req, res, next) => {
    try {
      const { workspace } = getAuthContext(res).membership;
      res.json({ data: await operations.health(workspace.id) });
    } catch (error) {
      next(error);
    }
    },
  );

  router.post(
    "/operations/dead-letters/:kind/:id/replay",
    requireWorkspacePermission("operations.replay"),
    async (req, res, next) => {
    try {
      const kind = operationKindSchema.parse(req.params.kind) as OperationFailureKind;
      const id = uuidSchema.parse(req.params.id);
      const input = replaySchema.parse(req.body);
      const context = getAuthContext(res);
      await operations.replay({
        workspaceId: context.membership.workspace.id,
        kind,
        id,
        reason: input.reason,
        forceUnknownDelivery: input.forceUnknownDelivery,
      });
      res.status(202).json({ replayScheduled: true });
    } catch (error) {
      next(error);
    }
    },
  );

  router.get("/settings", async (_req, res, next) => {
    try {
      const { workspace } = getAuthContext(res).membership;
      res.json({ data: await settings.getAdminSettings(workspace.id) });
    } catch (error) {
      next(error);
    }
  });

  router.get("/media/:id/access", async (req, res, next) => {
    try {
      const mediaId = uuidSchema.parse(req.params.id);
      const { workspace } = getAuthContext(res).membership;
      res.json({ data: await media.createSignedUrl(workspace.id, mediaId) });
    } catch (error) {
      next(error);
    }
  });

  router.put("/settings", requireWorkspacePermission("settings.manage"), async (req, res, next) => {
    try {
      const input = settingsSchema.parse(req.body);
      const { workspace } = getAuthContext(res).membership;
      res.json({ data: await settings.update(workspace.id, input) });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/settings/test-meta",
    requireWorkspacePermission("settings.manage"),
    async (_req, res, next) => {
    try {
      const { workspace } = getAuthContext(res).membership;
      res.json({ data: await meta.testConnection(workspace.id) });
    } catch (error) {
      next(error);
    }
    },
  );

  router.patch(
    "/leads/:id/status",
    requireWorkspacePermission("leads.manage"),
    async (req, res, next) => {
    try {
      const leadId = uuidSchema.parse(req.params.id);
      const body = statusSchema.parse(req.body);
      const context = getAuthContext(res);
      const lead = await leads.changeStatus({
        workspaceId: context.membership.workspace.id,
        leadId,
        status: body.status,
        note: body.note,
        changedBy: body.changedBy ?? context.userId,
      });
      res.json({ data: lead });
    } catch (error) {
      next(error);
    }
    },
  );

  return router;
}
