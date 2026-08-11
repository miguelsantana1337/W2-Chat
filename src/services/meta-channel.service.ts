import { createHash } from "node:crypto";

import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import type { ChannelRepository } from "../repositories/channel.repository.js";
import type { IdentityRepository } from "../repositories/identity.repository.js";
import type {
  ChannelAccountSummary,
  StoredMetaAccountCandidate,
} from "../types/channel.js";
import { decryptSecret, encryptSecret } from "../utils/encryption.js";
import {
  codeChallenge,
  createCodeVerifier,
  createOAuthState,
  stateHash,
  tokenFingerprint,
  verifyOAuthState,
} from "../utils/oauth-state.js";

interface MetaErrorBody {
  error?: { code?: number; type?: string; error_subcode?: number };
}

interface OAuthTokenBody extends MetaErrorBody {
  access_token?: string;
  expires_in?: number;
}

interface PageAccountBody extends MetaErrorBody {
  data?: Array<{
    id?: string;
    name?: string;
    access_token?: string;
    tasks?: string[];
    instagram_business_account?: { id?: string; username?: string; name?: string };
  }>;
}

interface PermissionBody extends MetaErrorBody {
  data?: Array<{ permission?: string; status?: string }>;
}

const requiredSubscriptionFields = ["comments", "messages"];

export class MetaChannelService {
  constructor(
    private readonly channels: ChannelRepository,
    private readonly identities: IdentityRepository,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  configuration() {
    const redirectUri = env.META_OAUTH_REDIRECT_URI ?? (
      env.PUBLIC_BASE_URL
        ? `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/channels/instagram/oauth/callback`
        : undefined
    );
    return {
      ready: Boolean(env.META_APP_ID && env.META_APP_SECRET && redirectUri),
      redirectUri,
      apiVersion: env.META_API_VERSION,
      permissions: env.metaOAuthScopes,
    };
  }

  async startOAuth(input: {
    userId: string;
    workspaceId: string;
    requestId?: string;
  }) {
    const config = this.requiredConfiguration();
    const state = createOAuthState(input.userId, input.workspaceId);
    const verifier = createCodeVerifier();
    const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
    await this.channels.createOAuthSession({
      workspaceId: input.workspaceId,
      userId: input.userId,
      stateHash: stateHash(state),
      encryptedCodeVerifier: encryptSecret(verifier),
      permissions: config.permissions,
      expiresAt,
      requestId: input.requestId,
    });

    const url = new URL(`https://www.facebook.com/${config.apiVersion}/dialog/oauth`);
    url.searchParams.set("client_id", env.META_APP_ID!);
    url.searchParams.set("redirect_uri", config.redirectUri);
    url.searchParams.set("state", state);
    url.searchParams.set("scope", config.permissions.join(","));
    url.searchParams.set("response_type", "code");
    url.searchParams.set("code_challenge", codeChallenge(verifier));
    url.searchParams.set("code_challenge_method", "S256");
    return { authorizationUrl: url.toString(), expiresAt };
  }

  async handleOAuthCallback(input: {
    userId: string;
    state: string;
    code?: string;
    providerError?: string;
  }) {
    const payload = verifyOAuthState(input.state);
    if (payload.userId !== input.userId) {
      throw new AppError("Esta autorização pertence a outra sessão.", 403, "OAUTH_SESSION_MISMATCH");
    }
    const membership = await this.identities.findMembership(input.userId, payload.workspaceId);
    if (!membership || !["owner", "admin"].includes(membership.role)) {
      throw new AppError("Acesso ao workspace da autorização foi removido.", 403, "OAUTH_WORKSPACE_FORBIDDEN");
    }

    const session = await this.channels.consumeOAuthState({
      stateHash: stateHash(input.state),
      userId: input.userId,
      workspaceId: payload.workspaceId,
    });

    if (input.providerError || !input.code) {
      await this.channels.markOAuthFailed({
        sessionId: session.id,
        userId: input.userId,
        workspaceId: payload.workspaceId,
        status: input.providerError === "access_denied" ? "cancelled" : "failed",
        errorCode: input.providerError === "access_denied" ? "user_cancelled" : "code_missing",
      });
      return { status: input.providerError === "access_denied" ? "cancelled" : "failed" } as const;
    }

    try {
      const config = this.requiredConfiguration();
      const verifier = decryptSecret(session.encrypted_code_verifier);
      if (!verifier) throw new AppError("PKCE inválido", 409, "OAUTH_STATE_INVALID");
      const token = await this.exchangeCode(input.code, verifier, config.redirectUri);
      const permissions = await this.fetchPermissions(token.accessToken);
      const candidates = await this.discoverAccounts(
        session.id,
        token.accessToken,
        permissions,
        token.expiresAt,
      );
      if (candidates.length === 0) {
        await this.channels.markOAuthFailed({
          sessionId: session.id,
          userId: input.userId,
          workspaceId: payload.workspaceId,
          status: "failed",
          errorCode: "no_eligible_accounts",
        });
        return { status: "no_eligible_accounts" } as const;
      }
      await this.channels.storeOAuthCandidates({
        sessionId: session.id,
        userId: input.userId,
        workspaceId: payload.workspaceId,
        encryptedCandidates: encryptSecret(JSON.stringify(candidates)),
      });
      return { status: "accounts_ready", sessionId: session.id } as const;
    } catch (error) {
      await this.channels.markOAuthFailed({
        sessionId: session.id,
        userId: input.userId,
        workspaceId: payload.workspaceId,
        status: "failed",
        errorCode: error instanceof AppError ? error.code : "provider_exchange_failed",
      });
      throw error;
    }
  }

  async listCandidates(workspaceId: string, userId: string, sessionId: string) {
    const session = await this.channels.getOAuthSession(workspaceId, userId, sessionId);
    const candidates = this.decryptCandidates(session.encrypted_candidates);
    return candidates.map(({ accessToken: _token, tokenExpiresAt: _expiry, ...candidate }) => candidate);
  }

  async connectCandidate(input: {
    workspaceId: string;
    userId: string;
    sessionId: string;
    candidateId: string;
    requestId?: string;
  }) {
    const session = await this.channels.getOAuthSession(input.workspaceId, input.userId, input.sessionId);
    const candidate = this.decryptCandidates(session.encrypted_candidates)
      .find((item) => item.id === input.candidateId);
    if (!candidate) {
      throw new AppError("Conta Meta não pertence a esta autorização.", 404, "OAUTH_ACCOUNT_NOT_FOUND");
    }

    let account = await this.channels.linkChannel({
      sessionId: input.sessionId,
      userId: input.userId,
      workspaceId: input.workspaceId,
      externalAccountId: candidate.externalAccountId,
      pageId: candidate.pageId,
      username: candidate.username,
      displayName: candidate.displayName,
      permissions: candidate.permissions,
      tokenExpiresAt: candidate.tokenExpiresAt,
      encryptedAccessToken: encryptSecret(candidate.accessToken),
      tokenFingerprint: tokenFingerprint(candidate.accessToken),
      requestId: input.requestId,
    });

    try {
      const subscription = await this.subscribe(candidate.externalAccountId, candidate.accessToken);
      account = await this.channels.updateConnection({
        workspaceId: input.workspaceId,
        channelId: account.id,
        status: subscription.verified ? "active" : "degraded",
        healthErrorCode: subscription.verified ? null : "subscription_not_verified",
        subscriptionState: subscription,
      });
    } catch (error) {
      account = await this.channels.updateConnection({
        workspaceId: input.workspaceId,
        channelId: account.id,
        status: "degraded",
        healthErrorCode: error instanceof AppError ? error.code : "subscription_failed",
        subscriptionState: { verified: false, fields: [], checkedAt: new Date().toISOString() },
      });
    }
    return account;
  }

  async getConnection(workspaceId: string) {
    return {
      configuration: this.configuration(),
      connection: await this.channels.getConnection(workspaceId),
    };
  }

  async health(workspaceId: string) {
    const account = await this.channels.getConnection(workspaceId);
    if (!account) throw new AppError("Instagram ainda não conectado.", 404, "CHANNEL_NOT_FOUND");
    if (account.status === "disconnected") return account;
    if (account.tokenExpiresAt && new Date(account.tokenExpiresAt).getTime() <= Date.now()) {
      return this.channels.updateConnection({
        workspaceId,
        channelId: account.id,
        status: "expired",
        healthErrorCode: "token_expired",
      });
    }

    const credential = await this.requiredCredential(workspaceId, account.externalAccountId);
    try {
      const url = new URL(
        `https://graph.instagram.com/${env.META_API_VERSION}/${account.externalAccountId}`,
      );
      url.searchParams.set("fields", "id,username,name");
      const body = await this.metaJson(url, {
        headers: { Authorization: `Bearer ${credential.accessToken}` },
      }) as { username?: string; name?: string };
      return this.channels.updateConnection({
        workspaceId,
        channelId: account.id,
        status: "active",
        username: body.username ?? account.username,
        displayName: body.name ?? account.displayName,
        healthErrorCode: null,
      });
    } catch (error) {
      const providerCode = error instanceof AppError
        ? (error.details as { providerCode?: number } | undefined)?.providerCode
        : undefined;
      const status = providerCode === 190 ? "expired" : "degraded";
      return this.channels.updateConnection({
        workspaceId,
        channelId: account.id,
        status,
        healthErrorCode: providerCode === 190 ? "token_invalid" : "provider_unavailable",
      });
    }
  }

  async disconnect(input: {
    workspaceId: string;
    userId: string;
    requestId?: string;
  }) {
    const account = await this.channels.getConnection(input.workspaceId);
    if (!account) return;
    let providerRevoked = false;
    try {
      const credential = await this.requiredCredential(input.workspaceId, account.externalAccountId);
      const url = new URL(
        `https://graph.instagram.com/${env.META_API_VERSION}/${account.externalAccountId}/subscribed_apps`,
      );
      const body = await this.metaJson(url, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${credential.accessToken}` },
      }) as { success?: boolean };
      providerRevoked = body.success === true;
    } catch {
      providerRevoked = false;
    }
    await this.channels.disconnect({
      workspaceId: input.workspaceId,
      channelId: account.id,
      actorUserId: input.userId,
      requestId: input.requestId,
      providerRevoked,
    });
  }

  async findWorkspaceIdByExternalAccount(externalAccountId: string) {
    return this.channels.findWorkspaceIdByExternalAccount(externalAccountId);
  }

  async recordUnrouted(events: Parameters<ChannelRepository["recordUnrouted"]>[0]) {
    return this.channels.recordUnrouted(events);
  }

  async credentialForSend(workspaceId: string, externalAccountId: string) {
    return this.requiredCredential(workspaceId, externalAccountId);
  }

  private requiredConfiguration() {
    const config = this.configuration();
    if (!config.ready || !config.redirectUri || !env.META_APP_ID || !env.META_APP_SECRET) {
      throw new AppError(
        "OAuth Meta ainda não foi provisionado pela W2.",
        503,
        "META_OAUTH_NOT_CONFIGURED",
      );
    }
    return { ...config, redirectUri: config.redirectUri };
  }

  private async exchangeCode(code: string, verifier: string, redirectUri: string) {
    const url = new URL(`https://graph.facebook.com/${env.META_API_VERSION}/oauth/access_token`);
    url.searchParams.set("client_id", env.META_APP_ID!);
    url.searchParams.set("client_secret", env.META_APP_SECRET!);
    url.searchParams.set("redirect_uri", redirectUri);
    url.searchParams.set("code", code);
    url.searchParams.set("code_verifier", verifier);
    const body = await this.metaJson(url) as OAuthTokenBody;
    if (!body.access_token) throw new AppError("Token Meta ausente", 502, "META_OAUTH_TOKEN_INVALID");
    return {
      accessToken: body.access_token,
      expiresAt: typeof body.expires_in === "number"
        ? new Date(Date.now() + body.expires_in * 1_000).toISOString()
        : null,
    };
  }

  private async fetchPermissions(accessToken: string) {
    const url = new URL(`https://graph.facebook.com/${env.META_API_VERSION}/me/permissions`);
    const body = await this.metaJson(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }) as PermissionBody;
    return (body.data ?? [])
      .filter((permission) => permission.status === "granted" && permission.permission)
      .map((permission) => permission.permission!);
  }

  private async discoverAccounts(
    sessionId: string,
    userAccessToken: string,
    permissions: string[],
    tokenExpiresAt: string | null,
  ): Promise<StoredMetaAccountCandidate[]> {
    const url = new URL(`https://graph.facebook.com/${env.META_API_VERSION}/me/accounts`);
    url.searchParams.set(
      "fields",
      "id,name,access_token,tasks,instagram_business_account{id,username,name}",
    );
    const body = await this.metaJson(url, {
      headers: { Authorization: `Bearer ${userAccessToken}` },
    }) as PageAccountBody;
    return (body.data ?? []).flatMap((page) => {
      const instagram = page.instagram_business_account;
      if (!page.id || !page.access_token || !instagram?.id) return [];
      const id = createHash("sha256")
        .update(`${sessionId}:${page.id}:${instagram.id}`)
        .digest("base64url")
        .slice(0, 24);
      return [{
        id,
        externalAccountId: instagram.id,
        pageId: page.id,
        username: instagram.username ?? null,
        displayName: instagram.name ?? page.name ?? `Instagram ${instagram.id}`,
        permissions,
        accessToken: page.access_token,
        tokenExpiresAt,
      }];
    });
  }

  private decryptCandidates(encrypted: string): StoredMetaAccountCandidate[] {
    const decrypted = decryptSecret(encrypted);
    if (!decrypted) throw new AppError("Contas Meta indisponíveis", 409, "OAUTH_ACCOUNT_ERROR");
    try {
      const parsed = JSON.parse(decrypted) as StoredMetaAccountCandidate[];
      if (!Array.isArray(parsed)) throw new Error("invalid candidates");
      return parsed;
    } catch {
      throw new AppError("Contas Meta inválidas", 409, "OAUTH_ACCOUNT_ERROR");
    }
  }

  private async subscribe(externalAccountId: string, accessToken: string) {
    const url = new URL(
      `https://graph.instagram.com/${env.META_API_VERSION}/${externalAccountId}/subscribed_apps`,
    );
    const response = await this.metaJson(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({ subscribed_fields: requiredSubscriptionFields.join(",") }),
    }) as { success?: boolean };
    if (response.success !== true) {
      throw new AppError("A Meta não confirmou a inscrição", 502, "META_SUBSCRIPTION_FAILED");
    }

    const verification = await this.metaJson(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    }) as { data?: Array<{ subscribed_fields?: string[] }> };
    const fields = [...new Set((verification.data ?? []).flatMap((item) => item.subscribed_fields ?? []))];
    return {
      verified: requiredSubscriptionFields.every((field) => fields.includes(field)),
      fields,
      checkedAt: new Date().toISOString(),
    };
  }

  private async requiredCredential(workspaceId: string, externalAccountId: string) {
    const stored = await this.channels.getCredential(workspaceId, externalAccountId);
    if (
      !stored ||
      stored.connection_status === "disconnected" ||
      stored.connection_status === "revoked" ||
      stored.connection_status === "expired" ||
      stored.credential.revoked_at ||
      !stored.credential.encrypted_access_token
    ) {
      throw new AppError("Canal desconectado; reconecte o Instagram.", 409, "CHANNEL_RECONNECT_REQUIRED");
    }
    const accessToken = decryptSecret(stored.credential.encrypted_access_token);
    if (!accessToken) throw new AppError("Credencial do canal inválida", 500, "CHANNEL_CREDENTIAL_ERROR");
    return {
      channelAccountId: stored.id,
      externalAccountId: stored.external_account_id,
      accessToken,
      tokenFingerprint: stored.credential.token_fingerprint,
    };
  }

  private async metaJson(url: URL, init?: RequestInit) {
    let response: Response;
    try {
      response = await this.fetchImpl(url, { ...init, signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new AppError("Meta temporariamente indisponível", 502, "META_NETWORK_ERROR", undefined);
    }
    const body = (await response.json().catch(() => ({}))) as MetaErrorBody;
    if (!response.ok) {
      throw new AppError("A Meta rejeitou a operação", 502, "META_API_ERROR", {
        status: response.status,
        providerCode: body.error?.code,
        providerSubcode: body.error?.error_subcode,
        providerType: body.error?.type,
      });
    }
    return body;
  }
}
