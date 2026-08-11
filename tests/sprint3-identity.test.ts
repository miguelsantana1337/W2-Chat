import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { requireSameOrigin } from "../src/middleware/same-origin.js";
import { requireWorkspaceRoles } from "../src/middleware/user-auth.js";
import { roleCan } from "../src/domain/authorization.js";
import { AuthService } from "../src/services/auth.service.js";
import { setAuthCookies } from "../src/utils/auth-cookies.js";

const identityMigration = readFileSync(
  resolve(process.cwd(), "supabase", "migrations", "007_identity_and_workspaces.sql"),
  "utf8",
);

describe("contratos de identidade e workspace", () => {
  it("cria workspace e owner na mesma função transacional", () => {
    const createFunction = identityMigration.match(
      /create or replace function create_workspace_with_owner[\s\S]+?\n\$\$;/,
    )?.[0];
    expect(createFunction).toContain("insert into workspaces");
    expect(createFunction).toContain("insert into workspace_memberships");
    expect(createFunction).toContain("'owner', 'active'");
    expect(createFunction).toContain("insert into audit_logs");
  });

  it("impede remoção do último owner e promoção por admin", () => {
    const membershipFunction = identityMigration.match(
      /create or replace function change_workspace_membership[\s\S]+?\n\$\$;/,
    )?.[0];
    expect(membershipFunction).toContain("OWNER_CHANGE_REQUIRES_OWNER");
    expect(membershipFunction).toContain("v_owner_count <= 1");
    expect(membershipFunction).toContain("LAST_OWNER_REQUIRED");
    expect(membershipFunction).toContain("membership.role_changed");
  });

  it("armazena apenas hash, expira e consome convite uma vez", () => {
    expect(identityMigration).toContain("token_hash bytea not null unique");
    expect(identityMigration).toContain("v_invitation.status <> 'pending'");
    expect(identityMigration).toContain("v_invitation.expires_at <= now()");
    expect(identityMigration).toContain("set status = 'accepted'");
    expect(identityMigration).toContain("INVITATION_EMAIL_MISMATCH");
  });

  it("RLS resolve membership pelo usuário autenticado", () => {
    expect(identityMigration).toContain("membership.user_id = auth.uid()");
    expect(identityMigration).toContain("membership.status = 'active'");
    expect(identityMigration).toContain("create policy workspaces_member_select");
    expect(identityMigration).toContain("create policy memberships_workspace_select");
    expect(identityMigration).not.toContain("grant all on table auth_audit_events to authenticated");
  });
});

describe("proteções HTTP da sessão", () => {
  it("cobre permissões permitidas e negadas dos cinco papéis", () => {
    expect(roleCan("owner", "workspace.manage")).toBe(true);
    expect(roleCan("admin", "members.manage")).toBe(true);
    expect(roleCan("builder", "leads.read")).toBe(true);
    expect(roleCan("builder", "settings.manage")).toBe(false);
    expect(roleCan("operator", "leads.manage")).toBe(true);
    expect(roleCan("operator", "members.manage")).toBe(false);
    expect(roleCan("viewer", "leads.read")).toBe(true);
    expect(roleCan("viewer", "leads.manage")).toBe(false);
    expect(roleCan("admin", "operations.replay")).toBe(true);
    expect(roleCan("owner", "settings.manage")).toBe(true);
  });

  it("rejeita mutação sem Origin e aceita origem do próprio host", () => {
    const denied = { status: vi.fn().mockReturnThis(), json: vi.fn() };
    const deniedNext = vi.fn();
    requireSameOrigin(
      { method: "POST", header: () => undefined } as never,
      denied as never,
      deniedNext,
    );
    expect(denied.status).toHaveBeenCalledWith(403);
    expect(deniedNext).not.toHaveBeenCalled();

    const headers: Record<string, string> = {
      origin: "https://app.fixture.test",
      host: "app.fixture.test",
    };
    const allowedNext = vi.fn();
    requireSameOrigin(
      { method: "PATCH", header: (name: string) => headers[name] } as never,
      {} as never,
      allowedNext,
    );
    expect(allowedNext).toHaveBeenCalledOnce();
  });

  it("aplica papel no servidor", () => {
    const middleware = requireWorkspaceRoles("owner", "admin");
    const response = {
      locals: { authContext: { membership: { role: "viewer" } } },
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();
    middleware({} as never, response as never, next);
    expect(response.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });

  it("cookies de token são HttpOnly e não são devolvidos no corpo", () => {
    const response = { cookie: vi.fn() };
    setAuthCookies(response as never, {
      access_token: "access-fixture",
      refresh_token: "refresh-fixture",
      expires_in: 3_600,
    } as never);
    expect(response.cookie).toHaveBeenCalledTimes(2);
    for (const call of response.cookie.mock.calls) {
      expect(call[2]).toMatchObject({ httpOnly: true, sameSite: "lax", path: "/" });
    }
  });
});

describe("serviço de autenticação", () => {
  it("retorna erro estável e audita login inválido sem credencial", async () => {
    const audit = vi.fn().mockResolvedValue(undefined);
    const identities = {
      recordAuthEvent: audit,
      getDisplayName: vi.fn(),
    };
    const client = {
      auth: {
        signInWithPassword: vi.fn().mockResolvedValue({
          data: { session: null, user: null },
          error: new Error("provider detail"),
        }),
      },
    };
    const service = new AuthService(
      identities as never,
      {} as never,
      () => client as never,
    );

    await expect(service.signIn("person@example.test", "secret-password", {
      requestId: "request-fixture",
      email: "person@example.test",
      ip: "203.0.113.10",
    })).rejects.toMatchObject({ statusCode: 401, code: "INVALID_CREDENTIALS" });

    expect(audit).toHaveBeenCalledOnce();
    const recorded = audit.mock.calls[0]?.[0];
    expect(recorded).not.toHaveProperty("email");
    expect(JSON.stringify(recorded)).not.toContain("secret-password");
  });
});
