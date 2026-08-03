import { timingSafeEqual } from "node:crypto";
import { Router } from "express";
import { z } from "zod";

import { env } from "../config/env.js";
import {
  ADMIN_COOKIE_NAME,
  createAdminSession,
  getCookie,
  verifyAdminSession,
} from "../utils/admin-session.js";

const loginSchema = z.object({ apiKey: z.string().min(1).max(500) });
const attempts = new Map<string, { count: number; resetAt: number }>();

function isBlocked(ip: string) {
  const now = Date.now();
  const attempt = attempts.get(ip);
  if (!attempt || attempt.resetAt <= now) {
    attempts.delete(ip);
    return false;
  }
  return attempt.count >= 8;
}

function registerFailure(ip: string) {
  const now = Date.now();
  const current = attempts.get(ip);
  if (!current || current.resetAt <= now) {
    attempts.set(ip, { count: 1, resetAt: now + 15 * 60 * 1_000 });
  } else {
    current.count += 1;
  }
}

function matchesApiKey(value: string) {
  const received = Buffer.from(value);
  const expected = Buffer.from(env.INTERNAL_API_KEY);
  return received.length === expected.length && timingSafeEqual(received, expected);
}

export function adminSessionRouter() {
  const router = Router();

  router.get("/session", (req, res) => {
    const session = getCookie(req.header("cookie"), ADMIN_COOKIE_NAME);
    res.json({ authenticated: verifyAdminSession(session) });
  });

  router.post("/session", (req, res) => {
    const ip = req.ip ?? "unknown";
    if (isBlocked(ip)) {
      res.status(429).json({ error: "too_many_attempts", message: "Tente novamente mais tarde." });
      return;
    }

    const { apiKey } = loginSchema.parse(req.body);
    if (!matchesApiKey(apiKey)) {
      registerFailure(ip);
      res.status(401).json({ error: "invalid_credentials", message: "Chave de acesso inválida." });
      return;
    }

    attempts.delete(ip);
    res.cookie(ADMIN_COOKIE_NAME, createAdminSession(), {
      httpOnly: true,
      secure: env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
      maxAge: env.ADMIN_SESSION_TTL_HOURS * 60 * 60 * 1_000,
    });
    res.json({ authenticated: true });
  });

  router.delete("/session", (_req, res) => {
    res.clearCookie(ADMIN_COOKIE_NAME, {
      httpOnly: true,
      secure: env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/",
    });
    res.status(204).send();
  });

  return router;
}
