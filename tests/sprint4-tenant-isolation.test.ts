import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { requirePlatformUser } from "../src/middleware/platform-auth.js";
import { requireWorkspaceContext } from "../src/middleware/user-auth.js";
import { LeadRepository } from "../src/repositories/lead.repository.js";
import { MediaCaptureRepository } from "../src/repositories/media-capture.repository.js";

const migration = readFileSync(
  resolve(process.cwd(), "supabase", "migrations", "008_tenant_isolation.sql"),
  "utf8",
);

const tenantTables = [
  "instagram_users",
  "leads",
  "lead_answers",
  "lead_media",
  "inbound_messages",
  "comment_triggers",
  "outbound_messages",
  "lead_status_history",
  "webhook_events",
  "app_settings",
  "settings_audit_log",
  "webhook_conversation_locks",
  "webhook_event_jobs",
  "outbound_commands",
  "media_capture_jobs",
  "operation_audit_log",
];

describe("contratos SQL de tenantização", () => {
  it.each(tenantTables)("%s recebe ownership obrigatório depois da reconciliação", (table) => {
    expect(migration).toContain(`alter table ${table} add column if not exists workspace_id uuid`);
    expect(migration).toContain(`alter table ${table} alter column workspace_id set not null`);
  });

  it("compara contagens, exige zero ownership nulo e documenta forward-fix", () => {
    expect(migration).toContain("create temporary table tenant_backfill_counts");
    expect(migration).toContain("tenant_migration_reconciliation");
    expect(migration).toContain("v_after <> v_row.before_count or v_null <> 0");
    expect(migration).toContain("TENANT_RECONCILIATION_FAILED");
    expect(migration).toContain("on conflict (id) do update");
  });

  it("aplica RLS por membership e namespace de Storage pelo primeiro segmento", () => {
    expect(migration).toContain("is_active_workspace_member(workspace_id)");
    expect(migration).toContain("active_workspace_role(workspace_id)");
    expect(migration).toContain("create policy lead_media_private_select on storage.objects");
    expect(migration).toContain("(storage.foldername(name))[1]");
    expect(migration).not.toMatch(/create policy[\s\S]+using \(true\)/);
  });

  it("separa autorização W2, exige motivo e mantém auditoria append-only", () => {
    expect(migration).toContain("create table platform_admin_users");
    expect(migration).toContain("create table support_access_grants");
    expect(migration).toContain("length(trim(reason)) between 10 and 500");
    expect(migration).toContain("support_access.granted");
    expect(migration).toContain("AUDIT_LOG_APPEND_ONLY");
  });

  it("possui transação e delimitadores PL/pgSQL balanceados", () => {
    expect(migration.trimStart().startsWith("begin;")).toBe(true);
    expect(migration.trimEnd().endsWith("commit;")).toBe(true);
    expect(migration.split("$$").length % 2).toBe(1);
  });
});

class QueryFixture {
  readonly filters: Array<[string, unknown]> = [];

  select() { return this; }
  eq(column: string, value: unknown) { this.filters.push([column, value]); return this; }
  maybeSingle() { return Promise.resolve({ data: null, error: null }); }
}

describe("escopo explícito mesmo com service role", () => {
  it("busca de lead por ID composto sempre inclui workspace", async () => {
    const query = new QueryFixture();
    const repository = new LeadRepository({ from: () => query } as never);
    await repository.findLeadByUserId("workspace-a", "instagram-user-b");
    expect(query.filters).toEqual([
      ["workspace_id", "workspace-a"],
      ["instagram_user_id", "instagram-user-b"],
    ]);
  });

  it("ID de mídia de outro workspace não produz URL assinada", async () => {
    const query = new QueryFixture();
    const repository = new MediaCaptureRepository({
      from: () => query,
      storage: { from: vi.fn() },
    } as never);
    await expect(repository.createSignedUrl("workspace-a", "media-from-b")).rejects.toMatchObject({
      code: "MEDIA_NOT_AVAILABLE",
    });
    expect(query.filters).toEqual([
      ["workspace_id", "workspace-a"],
      ["id", "media-from-b"],
    ]);
  });
});

describe("isolamento no boundary HTTP", () => {
  it("deep link para workspace B é negado quando a sessão só pertence ao A", async () => {
    const middleware = requireWorkspaceContext({
      findMembership: vi.fn().mockResolvedValue(null),
    } as never);
    const response = {
      locals: { userIdentity: { userId: "user-a" } },
    };
    const next = vi.fn();
    await middleware(
      {
        method: "GET",
        header: (name: string) =>
          name.toLowerCase() === "cookie" ? "w2_active_workspace=workspace-b" : undefined,
      } as never,
      response as never,
      next,
    );
    expect(next).toHaveBeenCalledWith(expect.objectContaining({
      code: "WORKSPACE_FORBIDDEN",
      statusCode: 403,
    }));
    expect(response.locals).not.toHaveProperty("authContext");
  });

  it("owner de workspace não recebe console W2 implicitamente", async () => {
    const middleware = requirePlatformUser({
      findIdentity: vi.fn().mockResolvedValue(null),
    } as never);
    const response = {
      locals: {
        userIdentity: { userId: "workspace-owner" },
        authContext: { membership: { role: "owner", workspace: { id: "workspace-a" } } },
      },
      status: vi.fn().mockReturnThis(),
      json: vi.fn(),
    };
    const next = vi.fn();
    await middleware({} as never, response as never, next);
    expect(response.status).toHaveBeenCalledWith(403);
    expect(next).not.toHaveBeenCalled();
  });
});
