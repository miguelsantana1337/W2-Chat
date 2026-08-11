import type { NextFunction, Request, Response } from "express";

import { AppError } from "../lib/app-error.js";
import { roleCan, type WorkspacePermission } from "../domain/authorization.js";
import type { IdentityRepository } from "../repositories/identity.repository.js";
import type { AuthService } from "../services/auth.service.js";
import type { RequestAuthContext, UserIdentity, WorkspaceRole } from "../types/identity.js";
import { readAuthCookies } from "../utils/auth-cookies.js";

export function requireUserSession(auth: AuthService) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identity = await auth.resolveRequest(req, res);
      if (!identity) {
        res.status(401).json({ error: "unauthorized", message: "Sessão expirada ou inválida." });
        return;
      }
      res.locals.userIdentity = identity;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireWorkspaceContext(identities: IdentityRepository) {
  return async (req: Request, res: Response, next: NextFunction) => {
    try {
      const identity = getUserIdentity(res);
      const { workspaceId } = readAuthCookies(req);
      if (!workspaceId) {
        throw new AppError("Selecione um workspace.", 409, "WORKSPACE_REQUIRED");
      }
      const membership = await identities.findMembership(identity.userId, workspaceId);
      if (!membership) {
        throw new AppError("Acesso ao workspace negado.", 403, "WORKSPACE_FORBIDDEN");
      }
      if (membership.workspace.status !== "active" && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        const pendingDeletion = membership.workspace.status === "pending_deletion";
        throw new AppError(pendingDeletion ? "Workspace congelado durante a exclusão." : "Workspace suspenso para mutações.",
          423, pendingDeletion ? "WORKSPACE_PENDING_DELETION" : "WORKSPACE_SUSPENDED");
      }
      res.locals.authContext = { ...identity, membership } satisfies RequestAuthContext;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireWorkspaceRoles(...allowed: WorkspaceRole[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const context = getAuthContext(res);
    if (!allowed.includes(context.membership.role)) {
      res.status(403).json({ error: "forbidden", message: "Seu papel não permite esta ação." });
      return;
    }
    next();
  };
}

export function requireWorkspacePermission(permission: WorkspacePermission) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const context = getAuthContext(res);
    if (!roleCan(context.membership.role, permission)) {
      res.status(403).json({ error: "forbidden", message: "Seu papel não permite esta ação." });
      return;
    }
    next();
  };
}

export function getUserIdentity(res: Response) {
  const identity = res.locals.userIdentity as UserIdentity | undefined;
  if (!identity) throw new AppError("Sessão ausente.", 401, "UNAUTHORIZED");
  return identity;
}

export function getAuthContext(res: Response) {
  const context = res.locals.authContext as RequestAuthContext | undefined;
  if (!context) throw new AppError("Workspace ausente.", 409, "WORKSPACE_REQUIRED");
  return context;
}
