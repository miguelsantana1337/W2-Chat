import { Router } from "express";
import { z } from "zod";

import { LEAD_STATUSES } from "../types/domain.js";
import { requireInternalApiKey } from "../middleware/admin-auth.js";
import type { LeadRepository } from "../repositories/lead.repository.js";
import type { SettingsService } from "../services/settings.service.js";
import type { MetaClient } from "../services/meta-client.js";
import { featureFlags } from "../config/runtime-feature-flags.js";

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
) {
  const router = Router();
  router.use(requireInternalApiKey);

  router.get("/leads", async (req, res, next) => {
    try {
      const query = listSchema.parse(req.query);
      const result = await leads.listLeads(query);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  router.get("/stats", async (_req, res, next) => {
    try {
      const data = await leads.getDashboardStats();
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

  router.get("/settings", async (_req, res, next) => {
    try {
      res.json({ data: await settings.getAdminSettings() });
    } catch (error) {
      next(error);
    }
  });

  router.put("/settings", async (req, res, next) => {
    try {
      const input = settingsSchema.parse(req.body);
      res.json({ data: await settings.update(input) });
    } catch (error) {
      next(error);
    }
  });

  router.post("/settings/test-meta", async (_req, res, next) => {
    try {
      res.json({ data: await meta.testConnection() });
    } catch (error) {
      next(error);
    }
  });

  router.patch("/leads/:id/status", async (req, res, next) => {
    try {
      const leadId = uuidSchema.parse(req.params.id);
      const body = statusSchema.parse(req.body);
      const lead = await leads.changeStatus({
        leadId,
        status: body.status,
        note: body.note,
        changedBy: body.changedBy,
      });
      res.json({ data: lead });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
