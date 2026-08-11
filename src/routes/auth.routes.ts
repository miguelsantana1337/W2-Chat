import { createHash, randomBytes } from "node:crypto";
import { Router, type Request } from "express";
import { z } from "zod";

import { env } from "../config/env.js";
import type { NotificationRepository } from "../repositories/notification.repository.js";
import {
  getAuthContext,
  getUserIdentity,
  requireUserSession,
  requireWorkspaceContext,
  requireWorkspacePermission,
} from "../middleware/user-auth.js";
import { requireSameOrigin } from "../middleware/same-origin.js";
import type { IdentityRepository } from "../repositories/identity.repository.js";
import type { AuthService } from "../services/auth.service.js";
import { WORKSPACE_ROLES } from "../types/identity.js";
import {
  clearAuthCookies,
  readAuthCookies,
  setActiveWorkspaceCookie,
  setAuthCookies,
} from "../utils/auth-cookies.js";

const emailSchema = z.email().trim().toLowerCase().max(254);
const credentialsSchema = z.object({
  email: emailSchema,
  password: z.string().min(8).max(128),
});
const signUpSchema = credentialsSchema.extend({
  displayName: z.string().trim().min(2).max(80),
});
const workspaceSchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).min(3).max(50),
});
const workspaceSelectionSchema = z.object({ workspaceId: z.uuid() });
const inviteSchema = z.object({
  email: emailSchema,
  role: z.enum(["admin", "builder", "operator", "viewer"]),
});
const acceptInviteSchema = z.object({ token: z.string().min(32).max(200) });
const recoveryConfirmationSchema = z.object({
  accessToken: z.string().min(20).max(4_000),
  refreshToken: z.string().min(20).max(4_000),
  password: z.string().min(8).max(128),
});
const membershipSchema = z.object({ role: z.enum(WORKSPACE_ROLES) });
const uuidSchema = z.uuid();

const attempts = new Map<string, { count: number; resetAt: number }>();

function attemptKey(ip: string, email: string) {
  return createHash("sha256").update(`${ip}:${email}`).digest("hex");
}

function isBlocked(key: string) {
  const current = attempts.get(key);
  if (!current || current.resetAt <= Date.now()) {
    attempts.delete(key);
    return false;
  }
  return current.count >= 8;
}

function recordFailure(key: string) {
  const current = attempts.get(key);
  if (!current || current.resetAt <= Date.now()) {
    attempts.set(key, { count: 1, resetAt: Date.now() + 15 * 60 * 1_000 });
    return;
  }
  current.count += 1;
}

function auditContext(req: Request) {
  return { requestId: String(req.id), ip: req.ip ?? "unknown" };
}

export function authRouter(auth: AuthService, identities: IdentityRepository, notifications?: NotificationRepository) {
  const router = Router();
  const sessionRequired = requireUserSession(auth);
  const workspaceRequired = requireWorkspaceContext(identities);

  router.use(requireSameOrigin);

  router.get("/session", async (req, res, next) => {
    try {
      const identity = await auth.resolveRequest(req, res);
      if (!identity) {
        res.json({ authenticated: false, user: null, workspaces: [], activeWorkspace: null });
        return;
      }
      const memberships = await identities.listMemberships(identity.userId);
      const requestedWorkspace = readAuthCookies(req).workspaceId;
      let activeWorkspace = memberships.find((item) => item.workspace.id === requestedWorkspace) ?? null;
      if (!requestedWorkspace && memberships.length === 1) {
        activeWorkspace = memberships[0] ?? null;
        if (activeWorkspace) setActiveWorkspaceCookie(res, activeWorkspace.workspace.id);
      }
      res.json({ authenticated: true, user: identity, workspaces: memberships, activeWorkspace });
    } catch (error) {
      next(error);
    }
  });

  router.post("/login", async (req, res, next) => {
    try {
      const input = credentialsSchema.parse(req.body);
      const key = attemptKey(req.ip ?? "unknown", input.email);
      if (isBlocked(key)) {
        res.status(429).json({ error: "too_many_attempts", message: "Tente novamente mais tarde." });
        return;
      }
      try {
        const result = await auth.signIn(input.email, input.password, {
          ...auditContext(req),
          email: input.email,
        });
        attempts.delete(key);
        setAuthCookies(res, result.session);
        const memberships = await identities.listMemberships(result.identity.userId);
        const activeWorkspace = memberships[0] ?? null;
        if (activeWorkspace) setActiveWorkspaceCookie(res, activeWorkspace.workspace.id);
        res.json({
          authenticated: true,
          user: result.identity,
          workspaces: memberships,
          activeWorkspace,
        });
      } catch (error) {
        recordFailure(key);
        throw error;
      }
    } catch (error) {
      next(error);
    }
  });

  router.post("/signup", async (req, res, next) => {
    try {
      const input = signUpSchema.parse(req.body);
      const result = await auth.signUp(input.email, input.password, input.displayName, {
        ...auditContext(req),
        email: input.email,
      });
      if (result.session) setAuthCookies(res, result.session);
      res.status(201).json({
        authenticated: Boolean(result.session),
        user: result.identity,
        workspaces: [],
        activeWorkspace: null,
        requiresEmailConfirmation: result.requiresEmailConfirmation,
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/recovery", async (req, res, next) => {
    try {
      const { email } = z.object({ email: emailSchema }).parse(req.body);
      await auth.requestRecovery(email, { ...auditContext(req), email });
      res.status(202).json({ accepted: true });
    } catch (error) {
      next(error);
    }
  });

  router.post("/recovery/confirm", async (req, res, next) => {
    try {
      const input = recoveryConfirmationSchema.parse(req.body);
      const result = await auth.confirmRecovery(
        input.accessToken,
        input.refreshToken,
        input.password,
        auditContext(req),
      );
      setAuthCookies(res, result.session);
      const memberships = await identities.listMemberships(result.identity.userId);
      const activeWorkspace = memberships[0] ?? null;
      if (activeWorkspace) setActiveWorkspaceCookie(res, activeWorkspace.workspace.id);
      res.json({
        authenticated: true,
        user: result.identity,
        workspaces: memberships,
        activeWorkspace,
      });
    } catch (error) {
      next(error);
    }
  });

  router.delete("/session", async (req, res, next) => {
    try {
      await auth.logout(req, res, auditContext(req));
      res.status(204).send();
    } catch (error) {
      clearAuthCookies(res);
      next(error);
    }
  });

  router.post("/workspaces", sessionRequired, async (req, res, next) => {
    try {
      const input = workspaceSchema.parse(req.body);
      const identity = getUserIdentity(res);
      const workspace = await identities.createWorkspace(identity.userId, input.name, input.slug);
      setActiveWorkspaceCookie(res, workspace.id);
      res.status(201).json({
        data: { userId: identity.userId, role: "owner", status: "active", workspace },
      });
    } catch (error) {
      next(error);
    }
  });

  router.post("/workspaces/select", sessionRequired, async (req, res, next) => {
    try {
      const { workspaceId } = workspaceSelectionSchema.parse(req.body);
      const identity = getUserIdentity(res);
      const membership = await identities.findMembership(identity.userId, workspaceId);
      if (!membership) {
        res.status(403).json({ error: "workspace_forbidden", message: "Acesso ao workspace negado." });
        return;
      }
      setActiveWorkspaceCookie(res, workspaceId);
      res.json({ data: membership });
    } catch (error) {
      next(error);
    }
  });

  router.post("/invitations/accept", sessionRequired, async (req, res, next) => {
    try {
      const { token } = acceptInviteSchema.parse(req.body);
      const identity = getUserIdentity(res);
      const workspaceId = await identities.acceptInvitation(identity.userId, hashToken(token));
      setActiveWorkspaceCookie(res, workspaceId);
      res.json({ accepted: true, workspaceId });
    } catch (error) {
      next(error);
    }
  });

  router.get("/members", sessionRequired, workspaceRequired, async (_req, res, next) => {
    try {
      const { membership } = getAuthContext(res);
      const [members, invitations] = await Promise.all([
        identities.listMembers(membership.workspace.id),
        ["owner", "admin"].includes(membership.role)
          ? identities.listInvitations(membership.workspace.id)
          : Promise.resolve([]),
      ]);
      res.json({ data: { members, invitations } });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/invitations",
    sessionRequired,
    workspaceRequired,
    requireWorkspacePermission("members.manage"),
    async (req, res, next) => {
      try {
        const input = inviteSchema.parse(req.body);
        const context = getAuthContext(res);
        const token = randomBytes(32).toString("base64url");
        const invitation = await identities.createInvitation({
          actorUserId: context.userId,
          workspaceId: context.membership.workspace.id,
          email: input.email,
          role: input.role,
          tokenHash: hashToken(token),
          expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1_000).toISOString(),
          requestId: String(req.id),
        });
        const baseUrl = env.PUBLIC_BASE_URL?.replace(/\/$/, "") ?? `${req.protocol}://${req.get("host")}`;
        await notifications?.enqueue({ workspaceId: context.membership.workspace.id, eventKey: `invitation:${invitation.id}`,
          recipient: input.email, templateKey: "workspace_invitation", variables: { workspace_name: context.membership.workspace.name,
            action_url: `${baseUrl}/#invite=${encodeURIComponent(token)}` }, trustedActionOrigin: new URL(baseUrl).origin });
        res.status(201).json({
          data: {
            id: invitation.id,
            delivery: notifications ? "queued" : "manual",
            inviteUrl: `${baseUrl}/#invite=${encodeURIComponent(token)}`,
          },
        });
      } catch (error) {
        next(error);
      }
    },
  );

  router.patch(
    "/members/:userId",
    sessionRequired,
    workspaceRequired,
    requireWorkspacePermission("members.manage"),
    async (req, res, next) => {
      try {
        const memberUserId = uuidSchema.parse(req.params.userId);
        const { role } = membershipSchema.parse(req.body);
        const context = getAuthContext(res);
        await identities.changeMembership({
          actorUserId: context.userId,
          workspaceId: context.membership.workspace.id,
          memberUserId,
          role,
          remove: false,
          requestId: String(req.id),
        });
        res.status(204).send();
      } catch (error) {
        next(error);
      }
    },
  );

  router.delete(
    "/members/:userId",
    sessionRequired,
    workspaceRequired,
    requireWorkspacePermission("members.manage"),
    async (req, res, next) => {
      try {
        const memberUserId = uuidSchema.parse(req.params.userId);
        const context = getAuthContext(res);
        await identities.changeMembership({
          actorUserId: context.userId,
          workspaceId: context.membership.workspace.id,
          memberUserId,
          role: "viewer",
          remove: true,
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

function hashToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}
