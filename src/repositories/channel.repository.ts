import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import type {
  ChannelAccountSummary,
  ChannelConnectionStatus,
} from "../types/channel.js";

interface ChannelRow {
  id: string;
  workspace_id: string;
  provider: "instagram";
  external_account_id: string;
  username: string | null;
  display_name: string | null;
  connection_status: ChannelConnectionStatus;
  permissions: string[];
  token_expires_at: string | null;
  last_health_check_at: string | null;
  health_error_code: string | null;
  subscription_state: Record<string, unknown>;
  channel_credentials?: unknown;
}

function related(value: unknown) {
  return Array.isArray(value) ? value[0] : value;
}

export class ChannelRepository {
  constructor(private readonly db: SupabaseClient) {}

  async createOAuthSession(input: {
    workspaceId: string;
    userId: string;
    stateHash: string;
    encryptedCodeVerifier: string;
    permissions: string[];
    expiresAt: string;
    requestId?: string;
  }) {
    const { data, error } = await this.db.from("oauth_authorization_sessions").insert({
      workspace_id: input.workspaceId,
      user_id: input.userId,
      state_hash: `\\x${input.stateHash}`,
      encrypted_code_verifier: input.encryptedCodeVerifier,
      requested_permissions: input.permissions,
      expires_at: input.expiresAt,
      request_id: input.requestId ?? null,
    }).select("id").single();
    if (error) throw new AppError("Falha ao iniciar autorização Meta", 500, "OAUTH_START_ERROR", error);
    return data.id as string;
  }

  async consumeOAuthState(input: {
    stateHash: string;
    userId: string;
    workspaceId: string;
  }) {
    const { data, error } = await this.db.rpc("consume_meta_oauth_state", {
      p_state_hash: `\\x${input.stateHash}`,
      p_user_id: input.userId,
      p_workspace_id: input.workspaceId,
    });
    if (error) {
      throw new AppError("Autorização Meta inválida, expirada ou já utilizada.", 409, "OAUTH_STATE_INVALID");
    }
    return (Array.isArray(data) ? data[0] : data) as {
      id: string;
      encrypted_code_verifier: string;
      requested_permissions: string[];
      request_id: string | null;
    };
  }

  async storeOAuthCandidates(input: {
    sessionId: string;
    userId: string;
    workspaceId: string;
    encryptedCandidates: string;
  }) {
    const { error } = await this.db.rpc("store_meta_oauth_candidates", {
      p_session_id: input.sessionId,
      p_user_id: input.userId,
      p_workspace_id: input.workspaceId,
      p_encrypted_candidates: input.encryptedCandidates,
    });
    if (error) throw new AppError("Falha ao preparar contas Meta", 500, "OAUTH_ACCOUNT_ERROR", error);
  }

  async markOAuthFailed(input: {
    sessionId: string;
    userId: string;
    workspaceId: string;
    status: "failed" | "cancelled";
    errorCode: string;
  }) {
    const { error } = await this.db.rpc("mark_meta_oauth_failed", {
      p_session_id: input.sessionId,
      p_user_id: input.userId,
      p_workspace_id: input.workspaceId,
      p_status: input.status,
      p_error_code: input.errorCode,
    });
    if (error) throw new AppError("Falha ao registrar OAuth", 500, "OAUTH_UPDATE_ERROR", error);
  }

  async getOAuthSession(workspaceId: string, userId: string, sessionId: string) {
    const { data, error } = await this.db
      .from("oauth_authorization_sessions")
      .select("id,encrypted_candidates,status,expires_at,requested_permissions,request_id")
      .eq("id", sessionId)
      .eq("workspace_id", workspaceId)
      .eq("user_id", userId)
      .eq("status", "accounts_ready")
      .gt("expires_at", new Date().toISOString())
      .maybeSingle();
    if (error) throw new AppError("Falha ao carregar autorização Meta", 500, "OAUTH_QUERY_ERROR", error);
    if (!data?.encrypted_candidates) {
      throw new AppError("Autorização Meta expirada ou indisponível.", 404, "OAUTH_SESSION_NOT_FOUND");
    }
    return data;
  }

  async linkChannel(input: {
    sessionId: string;
    userId: string;
    workspaceId: string;
    externalAccountId: string;
    pageId: string;
    username: string | null;
    displayName: string;
    permissions: string[];
    tokenExpiresAt: string | null;
    encryptedAccessToken: string;
    tokenFingerprint: string;
    requestId?: string;
  }) {
    const { data, error } = await this.db.rpc("link_meta_channel_account", {
      p_session_id: input.sessionId,
      p_user_id: input.userId,
      p_workspace_id: input.workspaceId,
      p_external_account_id: input.externalAccountId,
      p_page_id: input.pageId,
      p_username: input.username,
      p_display_name: input.displayName,
      p_permissions: input.permissions,
      p_token_expires_at: input.tokenExpiresAt,
      p_encrypted_access_token: input.encryptedAccessToken,
      p_token_fingerprint: input.tokenFingerprint,
      p_request_id: input.requestId ?? null,
    });
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (detail.includes("CHANNEL_ACCOUNT_ALREADY_LINKED")) {
        throw new AppError(
          "Esta conta profissional já está conectada a outro workspace.",
          409,
          "CHANNEL_ACCOUNT_ALREADY_LINKED",
        );
      }
      if (detail.includes("channel_accounts_one_live_provider_idx")) {
        throw new AppError(
          "Este workspace já possui um Instagram conectado. Desconecte-o antes de trocar de conta.",
          409,
          "CHANNEL_WORKSPACE_ALREADY_CONNECTED",
        );
      }
      throw new AppError("Falha ao conectar conta Meta", 500, "CHANNEL_LINK_ERROR", error);
    }
    return this.mapChannel(Array.isArray(data) ? data[0] : data);
  }

  async getConnection(workspaceId: string) {
    const live = await this.db
      .from("channel_accounts")
      .select("*,channel_credentials(token_fingerprint)")
      .eq("workspace_id", workspaceId)
      .eq("provider", "instagram")
      .not("connection_status", "in", "(disconnected,revoked)")
      .order("connected_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (live.error) {
      throw new AppError("Falha ao carregar canal", 500, "CHANNEL_QUERY_ERROR", live.error);
    }
    if (live.data) return this.mapChannel(live.data);

    const latest = await this.db
      .from("channel_accounts")
      .select("*,channel_credentials(token_fingerprint)")
      .eq("workspace_id", workspaceId)
      .eq("provider", "instagram")
      .order("disconnected_at", { ascending: false, nullsFirst: false })
      .limit(1)
      .maybeSingle();
    if (latest.error) {
      throw new AppError("Falha ao carregar canal", 500, "CHANNEL_QUERY_ERROR", latest.error);
    }
    return latest.data ? this.mapChannel(latest.data) : null;
  }

  async findWorkspaceIdByExternalAccount(externalAccountId: string) {
    const { data, error } = await this.db
      .from("channel_accounts")
      .select("workspace_id")
      .eq("provider", "instagram")
      .eq("external_account_id", externalAccountId)
      .not("connection_status", "in", "(disconnected,revoked)")
      .maybeSingle();
    if (error) throw new AppError("Falha ao rotear canal", 500, "CHANNEL_ROUTE_ERROR", error);
    return typeof data?.workspace_id === "string" ? data.workspace_id : null;
  }

  async getCredential(workspaceId: string, externalAccountId: string) {
    const { data, error } = await this.db
      .from("channel_accounts")
      .select("id,external_account_id,connection_status,token_expires_at,channel_credentials!inner(encrypted_access_token,token_fingerprint,revoked_at)")
      .eq("workspace_id", workspaceId)
      .eq("external_account_id", externalAccountId)
      .eq("provider", "instagram")
      .maybeSingle();
    if (error) throw new AppError("Falha ao carregar credencial do canal", 500, "CHANNEL_CREDENTIAL_ERROR", error);
    if (!data) return null;
    const credential = related(data.channel_credentials) as {
      encrypted_access_token: string | null;
      token_fingerprint: string;
      revoked_at: string | null;
    } | undefined;
    return credential ? { ...data, credential } : null;
  }

  async updateConnection(input: {
    workspaceId: string;
    channelId: string;
    status: ChannelConnectionStatus;
    username?: string | null;
    displayName?: string | null;
    healthErrorCode?: string | null;
    subscriptionState?: Record<string, unknown>;
  }) {
    const { data, error } = await this.db.from("channel_accounts").update({
      connection_status: input.status,
      last_health_check_at: new Date().toISOString(),
      health_error_code: input.healthErrorCode ?? null,
      ...(input.username !== undefined ? { username: input.username } : {}),
      ...(input.displayName !== undefined ? { display_name: input.displayName } : {}),
      ...(input.subscriptionState ? { subscription_state: input.subscriptionState } : {}),
    }).eq("workspace_id", input.workspaceId).eq("id", input.channelId).select("*").single();
    if (error) throw new AppError("Falha ao atualizar canal", 500, "CHANNEL_UPDATE_ERROR", error);
    return this.mapChannel(data);
  }

  async disconnect(input: {
    workspaceId: string;
    channelId: string;
    actorUserId: string;
    requestId?: string;
    providerRevoked: boolean;
  }) {
    const now = new Date().toISOString();
    const { error: credentialError } = await this.db.from("channel_credentials").update({
      encrypted_access_token: null,
      revoked_at: now,
    }).eq("channel_account_id", input.channelId);
    if (credentialError) throw new AppError("Falha ao invalidar credencial", 500, "CHANNEL_DISCONNECT_ERROR", credentialError);

    const { error } = await this.db.from("channel_accounts").update({
      connection_status: "disconnected",
      disconnected_at: now,
      health_error_code: null,
    }).eq("workspace_id", input.workspaceId).eq("id", input.channelId);
    if (error) throw new AppError("Falha ao desconectar canal", 500, "CHANNEL_DISCONNECT_ERROR", error);

    const { error: auditError } = await this.db.from("audit_logs").insert({
      workspace_id: input.workspaceId,
      actor_user_id: input.actorUserId,
      action: "channel.disconnected",
      resource_kind: "channel_account",
      resource_id: input.channelId,
      request_id: input.requestId ?? null,
      metadata: { provider_revoked: input.providerRevoked },
    });
    if (auditError) throw new AppError("Falha ao auditar desconexão", 500, "CHANNEL_AUDIT_ERROR", auditError);
  }

  async recordUnrouted(events: Array<{
    providerEventId: string;
    igAccountId?: string;
    eventType: string;
    payloadVersion: number;
    receivedAt: string;
  }>) {
    if (events.length === 0) return;
    const { error } = await this.db.from("unrouted_webhook_events").upsert(
      events.map((event) => ({
        provider_event_id: event.providerEventId,
        external_account_id: event.igAccountId ?? null,
        event_type: event.eventType,
        reason: "channel_account_not_found",
        payload_hash: createHash("sha256").update(event.providerEventId).digest("hex"),
        payload_metadata: { payload_version: event.payloadVersion },
        received_at: event.receivedAt,
      })),
      { onConflict: "provider_event_id", ignoreDuplicates: true },
    );
    if (error) throw new AppError("Falha ao registrar webhook não roteado", 500, "UNROUTED_EVENT_ERROR", error);
  }

  private mapChannel(value: unknown): ChannelAccountSummary {
    const row = value as ChannelRow;
    const credential = related(row.channel_credentials) as { token_fingerprint?: string } | undefined;
    return {
      id: row.id,
      workspaceId: row.workspace_id,
      provider: row.provider,
      externalAccountId: row.external_account_id,
      username: row.username,
      displayName: row.display_name,
      status: row.connection_status,
      permissions: row.permissions ?? [],
      tokenExpiresAt: row.token_expires_at,
      lastHealthCheckAt: row.last_health_check_at,
      healthErrorCode: row.health_error_code,
      subscriptionState: row.subscription_state ?? {},
      tokenFingerprint: credential?.token_fingerprint ?? null,
    };
  }
}
