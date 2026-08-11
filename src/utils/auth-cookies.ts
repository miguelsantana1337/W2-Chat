import type { Request, Response } from "express";
import type { Session } from "@supabase/supabase-js";

import { env } from "../config/env.js";
import { getCookie } from "./cookies.js";

export const AUTH_ACCESS_COOKIE = "w2_access_token";
export const AUTH_REFRESH_COOKIE = "w2_refresh_token";
export const ACTIVE_WORKSPACE_COOKIE = "w2_active_workspace";

const baseOptions = {
  httpOnly: true,
  secure: env.NODE_ENV === "production",
  sameSite: "lax" as const,
  path: "/",
};

export function readAuthCookies(req: Request) {
  const header = req.header("cookie");
  return {
    accessToken: getCookie(header, AUTH_ACCESS_COOKIE),
    refreshToken: getCookie(header, AUTH_REFRESH_COOKIE),
    workspaceId: getCookie(header, ACTIVE_WORKSPACE_COOKIE),
  };
}

export function setAuthCookies(res: Response, session: Session) {
  res.cookie(AUTH_ACCESS_COOKIE, session.access_token, {
    ...baseOptions,
    maxAge: Math.max(60, session.expires_in ?? 3_600) * 1_000,
  });
  res.cookie(AUTH_REFRESH_COOKIE, session.refresh_token, {
    ...baseOptions,
    maxAge: env.ADMIN_SESSION_TTL_HOURS * 60 * 60 * 1_000,
  });
}

export function clearAuthCookies(res: Response) {
  for (const name of [AUTH_ACCESS_COOKIE, AUTH_REFRESH_COOKIE, ACTIVE_WORKSPACE_COOKIE]) {
    res.clearCookie(name, baseOptions);
  }
}

export function setActiveWorkspaceCookie(res: Response, workspaceId: string) {
  res.cookie(ACTIVE_WORKSPACE_COOKIE, workspaceId, {
    ...baseOptions,
    maxAge: env.ADMIN_SESSION_TTL_HOURS * 60 * 60 * 1_000,
  });
}
