import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/config/runtime-feature-flags.js", () => ({
  featureFlags: { isEnabled: vi.fn((name: string) => name === "betaProgram") },
}));

import { evaluateCommentTrigger, keywordTriggerConfigSchema, matchKeyword } from "../src/automation/trigger-matcher.js";
import { AutomationService } from "../src/services/automation.service.js";
import type { WebhookEventRecord } from "../src/types/domain.js";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/016_triggers_campaigns_beta.sql"), "utf8");
const routes = readFileSync(resolve(process.cwd(), "src/routes/automation.routes.ts"), "utf8");
const platformRoutes = readFileSync(resolve(process.cwd(), "src/routes/platform.routes.ts"), "utf8");
const internalRoutes = readFileSync(resolve(process.cwd(), "src/routes/internal.routes.ts"), "utf8");
const operationsRepository = readFileSync(resolve(process.cwd(), "src/repositories/operations.repository.ts"), "utf8");
const page = readFileSync(resolve(process.cwd(), "web/src/components/AutomationPage.tsx"), "utf8");

const config = keywordTriggerConfigSchema.parse({
  matchMode: "contains", keywords: ["Quero participar"],
  normalization: { caseInsensitive: true, accentInsensitive: true },
  mediaScope: { mode: "selected", mediaIds: ["media-a"] },
});

const event: WebhookEventRecord = {
  id: "00000000-0000-4000-8000-000000000013", workspace_id: "workspace-a",
  provider_event_id: "comment:fixture", event_type: "comment", ig_account_id: "account-a",
  conversation_key: "account-a:user-a", occurred_at: "2026-08-11T12:00:00.000Z",
  received_at: "2026-08-11T12:00:01.000Z", payload_version: 1, attempts: 1,
  payload: { value: { id: "comment-a", from: { id: "user-a", username: "fixture" },
    text: "EU QUERO PARTICIPÁR", media: { id: "media-a" } } },
};

function service(overrides: Record<string, unknown> = {}) {
  const repository = {
    betaStatus: vi.fn().mockResolvedValue({ status: "enabled" }),
    channelByExternalId: vi.fn().mockResolvedValue({ id: "channel-a", connection_status: "active", permissions: ["instagram_manage_comments"] }),
    conversationPaused: vi.fn().mockResolvedValue(false), activeWaitingExecution: vi.fn().mockResolvedValue(null),
    activeRules: vi.fn().mockResolvedValue([{ id: "trigger-a", campaign_id: "campaign-a", type: "comment_keyword",
      trigger_versions: { id: "trigger-version-a", version_number: 3, type: "comment_keyword", config, priority: 10, flow_version_id: "flow-version-a" } }]),
    recordDecision: vi.fn().mockResolvedValue({ id: "decision-a" }),
    ...overrides,
  };
  const domain = { resolveInboundIdentity: vi.fn().mockResolvedValue({ id: "contact-a" }),
    enrollContact: vi.fn().mockResolvedValue({ id: "enrollment-a" }) };
  const engine = { start: vi.fn().mockResolvedValue({ execution: { id: "execution-a" } }), runtime: { acceptInput: vi.fn() } };
  return { repository, domain, engine, automation: new AutomationService(repository as never, domain as never, {} as never, engine as never) };
}

describe("triggers determinísticos", () => {
  it("normaliza acentos/caixa e explica escopo, autoria e payload incompleto", () => {
    expect(matchKeyword(config, "EU QUERO PARTICIPÁR!")).toMatchObject({ matched: true, keyword: "quero participar" });
    expect(evaluateCommentTrigger({ config, text: "quero participar", mediaId: "media-b", authorId: "user-a", accountId: "account-a" }))
      .toEqual({ matched: false, reason: "media_out_of_scope" });
    expect(evaluateCommentTrigger({ config, text: "quero participar", mediaId: "media-a", authorId: "account-a", accountId: "account-a" }))
      .toEqual({ matched: false, reason: "own_comment" });
    expect(evaluateCommentTrigger({ config, mediaId: "media-a", authorId: "user-a", accountId: "account-a" }))
      .toEqual({ matched: false, reason: "comment_text_missing" });
  });

  it("inicia a versão fixa com chaves idempotentes e registra a decisão", async () => {
    const context = service();
    await expect(context.automation.tryRoute(event)).resolves.toBe(true);
    expect(context.domain.enrollContact).toHaveBeenCalledWith("workspace-a", "campaign-a", "contact-a", event.id);
    expect(context.engine.start).toHaveBeenCalledWith(expect.objectContaining({
      flowVersionId: "flow-version-a", sourceEventId: event.id, idempotencyKey: `route:${event.id}`,
      initialState: { entry_private_reply_comment_id: "comment-a" },
    }));
    expect(context.repository.recordDecision).toHaveBeenCalledWith(expect.objectContaining({
      trigger_version_id: "trigger-version-a", execution_id: "execution-a", reason: "keyword_matched",
    }));
  });

  it("respeita pausa humana e capacidade da conexão antes do runtime", async () => {
    const paused = service({ conversationPaused: vi.fn().mockResolvedValue(true) });
    await paused.automation.tryRoute(event);
    expect(paused.engine.start).not.toHaveBeenCalled();
    expect(paused.repository.recordDecision).toHaveBeenCalledWith(expect.objectContaining({ reason: "automation_paused_by_human" }));

    const denied = service({ channelByExternalId: vi.fn().mockResolvedValue({ id: "channel-a", connection_status: "active", permissions: [] }) });
    await denied.automation.tryRoute(event);
    expect(denied.engine.start).not.toHaveBeenCalled();
    expect(denied.repository.recordDecision).toHaveBeenCalledWith(expect.objectContaining({ reason: "channel_capability_missing" }));
  });
});

describe("campanha versionada e beta controlado", () => {
  it("mantém snapshots/ledger imutáveis, lifecycle completo e private reply inicial", () => {
    for (const contract of ["create table trigger_versions", "create table campaign_versions", "trigger_versions_immutable",
      "campaign_versions_immutable", "trigger_decisions_immutable", "unique (workspace_id, source_event_id)",
      "draft' and new.status in ('scheduled','active','archived')", "CAMPAIGN_FLOW_UNPUBLISHED",
      "CAMPAIGN_REPUBLICATION_REQUIRED", "entry_private_reply_comment_id", "p_source_event_id::text"]) expect(migration).toContain(contract);
    expect(migration.split("$$").length % 2).toBe(1);
    expect(migration.trimEnd().endsWith("commit;")).toBe(true);
  });

  it("expõe preview, capacidades, explicação, feedback e suporte com grant", () => {
    for (const path of ["/triggers/preview", "/capabilities", "/executions/:id", "/beta/feedback"]) expect(routes).toContain(path);
    expect(platformRoutes).toContain("/workspaces/:id/beta");
    expect(platformRoutes).toContain("/workspaces/:id/executions/:executionId");
    expect(internalRoutes).toContain('requireWorkspacePermission("operations.replay")');
    expect(operationsRepository).toContain("replay_operational_failure_scoped");
    for (const label of ["Campanhas e gatilhos", "Testar exemplos", "Explicar execução", "Feedback do beta", "Revogação imediata"]) {
      expect(page).toContain(label);
    }
  });
});
