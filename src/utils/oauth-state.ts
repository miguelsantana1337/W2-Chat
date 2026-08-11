import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import type { OAuthStatePayload } from "../types/channel.js";

const signingKey = Buffer.from(env.oauthStateSigningKey, "hex");

function signature(encodedPayload: string) {
  return createHmac("sha256", signingKey).update(encodedPayload).digest("base64url");
}

export function createOAuthState(userId: string, workspaceId: string, ttlSeconds = 600) {
  const payload: OAuthStatePayload = {
    version: 1,
    nonce: randomBytes(24).toString("base64url"),
    userId,
    workspaceId,
    expiresAt: Math.floor(Date.now() / 1_000) + ttlSeconds,
  };
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${encodedPayload}.${signature(encodedPayload)}`;
}

export function verifyOAuthState(state: string): OAuthStatePayload {
  const [encodedPayload, receivedSignature, extra] = state.split(".");
  if (!encodedPayload || !receivedSignature || extra) {
    throw new AppError("Autorização OAuth inválida ou expirada.", 400, "OAUTH_STATE_INVALID");
  }
  const expectedSignature = signature(encodedPayload);
  const received = Buffer.from(receivedSignature);
  const expected = Buffer.from(expectedSignature);
  if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
    throw new AppError("Autorização OAuth inválida ou expirada.", 400, "OAUTH_STATE_INVALID");
  }

  let payload: OAuthStatePayload;
  try {
    payload = JSON.parse(Buffer.from(encodedPayload, "base64url").toString("utf8")) as OAuthStatePayload;
  } catch {
    throw new AppError("Autorização OAuth inválida ou expirada.", 400, "OAUTH_STATE_INVALID");
  }
  if (
    payload.version !== 1 ||
    !payload.nonce ||
    !payload.userId ||
    !payload.workspaceId ||
    payload.expiresAt <= Math.floor(Date.now() / 1_000)
  ) {
    throw new AppError("Autorização OAuth inválida ou expirada.", 400, "OAUTH_STATE_INVALID");
  }
  return payload;
}

export function stateHash(state: string) {
  return createHash("sha256").update(state).digest("hex");
}

export function createCodeVerifier() {
  return randomBytes(48).toString("base64url");
}

export function codeChallenge(verifier: string) {
  return createHash("sha256").update(verifier).digest("base64url");
}

export function tokenFingerprint(token: string) {
  return createHash("sha256").update(token).digest("hex").slice(0, 20);
}
