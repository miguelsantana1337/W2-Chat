import { Router } from "express";
import { z } from "zod";

import { getAuthContext, requireWorkspacePermission } from "../middleware/user-auth.js";
import type { MetaChannelService } from "../services/meta-channel.service.js";

const uuidSchema = z.uuid();
const connectSchema = z.object({
  candidateId: z.string().trim().min(8).max(100),
});

export function channelRouter(metaChannels: MetaChannelService) {
  const router = Router();

  router.get(
    "/instagram/connection",
    requireWorkspacePermission("settings.read"),
    async (_req, res, next) => {
      try {
        const context = getAuthContext(res);
        res.json({
          data: await metaChannels.getConnection(context.membership.workspace.id),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/instagram/oauth/start",
    requireWorkspacePermission("settings.manage"),
    async (req, res, next) => {
      try {
        const context = getAuthContext(res);
        res.status(201).json({
          data: await metaChannels.startOAuth({
            userId: context.userId,
            workspaceId: context.membership.workspace.id,
            requestId: String(req.id),
          }),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.get(
    "/instagram/oauth/sessions/:id/accounts",
    requireWorkspacePermission("settings.manage"),
    async (req, res, next) => {
      try {
        const context = getAuthContext(res);
        const sessionId = uuidSchema.parse(req.params.id);
        res.json({
          data: await metaChannels.listCandidates(
            context.membership.workspace.id,
            context.userId,
            sessionId,
          ),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/instagram/oauth/sessions/:id/connect",
    requireWorkspacePermission("settings.manage"),
    async (req, res, next) => {
      try {
        const context = getAuthContext(res);
        const sessionId = uuidSchema.parse(req.params.id);
        const input = connectSchema.parse(req.body);
        res.status(201).json({
          data: await metaChannels.connectCandidate({
            workspaceId: context.membership.workspace.id,
            userId: context.userId,
            sessionId,
            candidateId: input.candidateId,
            requestId: String(req.id),
          }),
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.post(
    "/instagram/health",
    requireWorkspacePermission("settings.manage"),
    async (_req, res, next) => {
      try {
        const context = getAuthContext(res);
        res.json({ data: await metaChannels.health(context.membership.workspace.id) });
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/instagram/connection",
    requireWorkspacePermission("settings.manage"),
    async (req, res, next) => {
      try {
        const context = getAuthContext(res);
        await metaChannels.disconnect({
          workspaceId: context.membership.workspace.id,
          userId: context.userId,
          requestId: String(req.id),
        });
        res.status(204).send();
      } catch (error) {
        next(error);
      }
    },
  );

  return router;
}
