import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { MetaChannelService } from "../src/services/meta-channel.service.js";
import { encryptSecret } from "../src/utils/encryption.js";
import { createOAuthState, verifyOAuthState } from "../src/utils/oauth-state.js";

const migration = readFileSync(
  resolve(process.cwd(), "supabase", "migrations", "009_meta_oauth_channels.sql"),
  "utf8",
);
const callbackRoutes = readFileSync(
  resolve(process.cwd(), "src", "routes", "channel-oauth-callback.routes.ts"),
  "utf8",
);
const appSource = readFileSync(resolve(process.cwd(), "src", "app.ts"), "utf8");
const webhookRoutes = readFileSync(
  resolve(process.cwd(), "src", "routes", "meta-webhook.routes.ts"),
  "utf8",
);
const settingsUi = readFileSync(
  resolve(process.cwd(), "web", "src", "components", "SettingsPage.tsx"),
  "utf8",
);

describe("estado OAuth Meta", () => {
  it("é assinado, vincula usuário/workspace e expira", () => {
    const state = createOAuthState("user-a", "workspace-a", 60);
    expect(verifyOAuthState(state)).toMatchObject({
      version: 1,
      userId: "user-a",
      workspaceId: "workspace-a",
    });

    const [payload, signature] = state.split(".");
    expect(() => verifyOAuthState(`${payload}x.${signature}`)).toThrowError(
      expect.objectContaining({ code: "OAUTH_STATE_INVALID" }),
    );
    expect(() => verifyOAuthState(createOAuthState("user-a", "workspace-a", -1))).toThrowError(
      expect.objectContaining({ code: "OAUTH_STATE_INVALID" }),
    );
  });

  it("rejeita callback aberto por outra sessão antes de consumir o state", async () => {
    const channels = { consumeOAuthState: vi.fn() };
    const identities = { findMembership: vi.fn() };
    const service = new MetaChannelService(channels as never, identities as never);

    await expect(service.handleOAuthCallback({
      userId: "user-b",
      state: createOAuthState("user-a", "workspace-a"),
      code: "provider-code-fixture",
    })).rejects.toMatchObject({ code: "OAUTH_SESSION_MISMATCH", statusCode: 403 });
    expect(channels.consumeOAuthState).not.toHaveBeenCalled();
  });
});

describe("cofre e seleção de conta", () => {
  it("nunca devolve token nem validade secreta na lista de contas elegíveis", async () => {
    const channels = {
      getOAuthSession: vi.fn().mockResolvedValue({
        encrypted_candidates: encryptSecret(JSON.stringify([{
          id: "candidate-fixture",
          externalAccountId: "ig-account-fixture",
          pageId: "page-fixture",
          username: "conta_fixture",
          displayName: "Conta Fixture",
          permissions: ["instagram_basic"],
          accessToken: "provider-access-token-fixture",
          tokenExpiresAt: "2099-01-01T00:00:00.000Z",
        }])),
      }),
    };
    const service = new MetaChannelService(channels as never, {} as never);
    const candidates = await service.listCandidates("workspace-a", "user-a", "session-a");

    expect(candidates).toEqual([expect.objectContaining({
      id: "candidate-fixture",
      externalAccountId: "ig-account-fixture",
    })]);
    expect(JSON.stringify(candidates)).not.toContain("provider-access-token-fixture");
    expect(candidates[0]).not.toHaveProperty("accessToken");
    expect(candidates[0]).not.toHaveProperty("tokenExpiresAt");
  });

  it("bloqueia envio quando a credencial expirou", async () => {
    const channels = {
      getCredential: vi.fn().mockResolvedValue({
        id: "channel-a",
        external_account_id: "ig-account-a",
        connection_status: "expired",
        token_expires_at: "2020-01-01T00:00:00.000Z",
        credential: {
          encrypted_access_token: encryptSecret("expired-token-fixture"),
          token_fingerprint: "fingerprint",
          revoked_at: null,
        },
      }),
    };
    const service = new MetaChannelService(channels as never, {} as never);
    await expect(service.credentialForSend("workspace-a", "ig-account-a")).rejects.toMatchObject({
      code: "CHANNEL_RECONNECT_REQUIRED",
    });
  });
});

describe("contratos do Sprint 5", () => {
  it("isola conta globalmente, credenciais e candidatos no service role", () => {
    expect(migration).toContain("unique (provider, external_account_id)");
    expect(migration).toContain("channel_accounts_one_live_provider_idx");
    expect(migration).toContain("create table channel_credentials");
    expect(migration).toContain("encrypted_access_token text");
    expect(migration).toContain("token_fingerprint text not null");
    expect(migration).toContain("create table channel_credential_history");
    expect(migration).toContain("channel_credential_history_append_only");
    expect(migration).toMatch(
      /revoke all on table channel_credentials,[\s\S]+from public, anon, authenticated/,
    );
  });

  it("consome state uma vez e elimina candidatos depois da conexão", () => {
    expect(migration).toContain("and status = 'pending'");
    expect(migration).toContain("and consumed_at is null");
    expect(migration).toContain("set status = 'exchanging', consumed_at = now()");
    expect(migration).toContain("set status = 'completed', encrypted_candidates = null");
  });

  it("registra evento assinado sem rota e não o entrega ao worker", () => {
    expect(migration).toContain("create table unrouted_webhook_events");
    expect(migration).toContain("unrouted_webhook_events_append_only");
    expect(webhookRoutes).toContain("await metaChannels.recordUnrouted(unroutedEvents)");
    expect(webhookRoutes.indexOf("recordUnrouted")).toBeLessThan(
      webhookRoutes.indexOf("events.enqueue(routedEvents)"),
    );
  });

  it("remove parâmetros OAuth da URL final e não faz auto-log do callback", () => {
    expect(callbackRoutes).toContain("Never leave the provider code or signed state");
    expect(callbackRoutes).toContain("res.redirect(303, destination");
    expect(callbackRoutes).not.toContain("code=${");
    expect(appSource).toContain(
      'req.url?.startsWith("/channels/instagram/oauth/callback")',
    );
  });

  it("oferece conexão guiada sem campos de segredo no painel", () => {
    expect(settingsUi).toContain("Conectar Instagram");
    expect(settingsUi).toContain("Escolha o Instagram");
    expect(settingsUi).not.toContain("Access token");
    expect(settingsUi).not.toContain("App Secret");
    expect(settingsUi).not.toContain("Verify Token");
  });

  it("mantém a migration transacional e PL/pgSQL balanceado", () => {
    expect(migration.trimStart().startsWith("begin;")).toBe(true);
    expect(migration.trimEnd().endsWith("commit;")).toBe(true);
    expect(migration.split("$$").length % 2).toBe(1);
  });
});
