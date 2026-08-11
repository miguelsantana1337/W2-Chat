import type { NextFunction, Request, Response } from "express";

import { env } from "../config/env.js";

const safeMethods = new Set(["GET", "HEAD", "OPTIONS"]);

export function requireSameOrigin(req: Request, res: Response, next: NextFunction) {
  if (safeMethods.has(req.method)) {
    next();
    return;
  }

  const origin = req.header("origin");
  const host = req.header("host");
  const configuredOrigin = env.PUBLIC_BASE_URL ? new URL(env.PUBLIC_BASE_URL).origin : undefined;
  let sameHost = false;
  try {
    sameHost = Boolean(origin && host && new URL(origin).host === host);
  } catch {
    sameHost = false;
  }

  if (!origin || (!sameHost && origin !== configuredOrigin)) {
    res.status(403).json({ error: "csrf_rejected", message: "Origem da requisição não autorizada." });
    return;
  }
  next();
}
