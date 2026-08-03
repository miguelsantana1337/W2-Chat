import { createHmac, timingSafeEqual } from "node:crypto";

import { env } from "../config/env.js";

export const ADMIN_COOKIE_NAME = "w2_admin_session";

function sign(value: string) {
  return createHmac("sha256", env.INTERNAL_API_KEY).update(value).digest("base64url");
}

export function createAdminSession() {
  const expiresAt = Date.now() + env.ADMIN_SESSION_TTL_HOURS * 60 * 60 * 1_000;
  const payload = Buffer.from(JSON.stringify({ expiresAt })).toString("base64url");
  return `${payload}.${sign(payload)}`;
}

export function verifyAdminSession(token: string | undefined) {
  if (!token) return false;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return false;

  const expected = Buffer.from(sign(payload));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return false;

  try {
    const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
      expiresAt?: number;
    };
    return typeof decoded.expiresAt === "number" && decoded.expiresAt > Date.now();
  } catch {
    return false;
  }
}

export function getCookie(cookieHeader: string | undefined, name: string) {
  for (const part of cookieHeader?.split(";") ?? []) {
    const [key, ...valueParts] = part.trim().split("=");
    if (key === name) return decodeURIComponent(valueParts.join("="));
  }
  return undefined;
}

