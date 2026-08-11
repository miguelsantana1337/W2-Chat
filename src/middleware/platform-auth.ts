import type { NextFunction, Request, Response } from "express";

import type {
  PlatformIdentity,
  PlatformRepository,
  PlatformRole,
} from "../repositories/platform.repository.js";
import { getUserIdentity } from "./user-auth.js";

export function requirePlatformUser(platform: PlatformRepository) {
  return async (_req: Request, res: Response, next: NextFunction) => {
    try {
      const user = getUserIdentity(res);
      const identity = await platform.findIdentity(user.userId);
      if (!identity) {
        res.status(403).json({ error: "platform_forbidden", message: "Acesso W2 negado." });
        return;
      }
      res.locals.platformIdentity = identity;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requirePlatformRoles(...roles: PlatformRole[]) {
  return (_req: Request, res: Response, next: NextFunction) => {
    const identity = getPlatformIdentity(res);
    if (!roles.includes(identity.role)) {
      res.status(403).json({ error: "platform_forbidden", message: "Papel W2 insuficiente." });
      return;
    }
    next();
  };
}

export function getPlatformIdentity(res: Response) {
  return res.locals.platformIdentity as PlatformIdentity;
}
