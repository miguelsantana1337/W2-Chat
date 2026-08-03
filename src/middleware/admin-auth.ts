import { timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";

import { env } from "../config/env.js";
import { ADMIN_COOKIE_NAME, getCookie, verifyAdminSession } from "../utils/admin-session.js";

function safeEqual(left: string, right: string) {
  const leftBuffer = Buffer.from(left);
  const rightBuffer = Buffer.from(right);
  return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
}

export function requireInternalApiKey(req: Request, res: Response, next: NextFunction) {
  const authorization = req.header("authorization") ?? "";
  const [scheme, token] = authorization.split(" ");
  const session = getCookie(req.header("cookie"), ADMIN_COOKIE_NAME);

  const validBearer = scheme === "Bearer" && token && safeEqual(token, env.INTERNAL_API_KEY);
  if (!validBearer && !verifyAdminSession(session)) {
    res.status(401).json({ error: "unauthorized", message: "Token interno inválido." });
    return;
  }

  next();
}
