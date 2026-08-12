import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { roleCan } from "../src/domain/authorization.js";
import { AppError } from "../src/lib/app-error.js";
import { GenericDomainService, validateDomainFieldValue } from "../src/services/generic-domain.service.js";
import { OutboundDispatcher } from "../src/services/outbound-dispatcher.js";
import type { OutboundCommandRecord } from "../src/types/domain.js";

const migration = readFileSync(
  resolve(process.cwd(), "supabase", "migrations", "010_generic_domain_and_legacy_backfill.sql"),
  "utf8",
);
const conversationSource = readFileSync(
  resolve(process.cwd(), "src", "services", "conversation.service.ts"),
  "utf8",
);

describe("domínio genérico SQL", () => {
  it.each([
    "contacts",
    "contact_identities",
    "custom_field_definitions",
    "contact_field_values",
    "tags",
    "contact_tags",
    "flows",
    "flow_versions",
    "campaigns",
    "triggers",
    "campaign_enrollments",
    "contact_communication_preferences",
  ])("cria %s com ownership explícito", (table) => {
    const definition = migration.match(new RegExp(`create table ${table} \\([\\s\\S]+?\\n\\);`))?.[0];
    expect(definition).toContain("workspace_id uuid not null");
  });

  it("separa pessoa e identidade sem merge por similaridade", () => {
    expect(migration).toContain("unique (channel_account_id, external_contact_id)");
    expect(migration).not.toMatch(/unique \(workspace_id, email_normalized\)/);
    expect(migration).not.toMatch(/unique \(workspace_id, phone_e164\)/);
    expect(migration).toContain("pg_advisory_xact_lock");
    expect(migration).toContain("profile_snapshot = profile_snapshot || v_snapshot");
  });

  it("mantém chave de campo estável, tags idempotentes e origem", () => {
    expect(migration).toContain("unique (workspace_id, key)");
    expect(migration).toContain("primary key (contact_id, field_definition_id)");
    expect(migration).toContain("primary key (contact_id, tag_id)");
    expect(migration).toContain("source_type text not null");
    expect(migration).toContain("applied_by_type text not null");
    expect(roleCan("builder", "domain.define")).toBe(true);
    expect(roleCan("operator", "domain.define")).toBe(false);
  });

  it("publica snapshot/hash e torna a versão imutável", () => {
    expect(migration).toContain("draft_revision bigint not null default 1");
    expect(migration).toContain("FLOW_REVISION_CONFLICT");
    expect(migration).toContain("encode(extensions.digest(v_flow.draft_graph::text, 'sha256'), 'hex')");
    expect(migration).toContain("flow_versions_immutable");
    expect(migration).toContain("IMMUTABLE_DOMAIN_ROW");
  });

  it("modela lifecycle, versão fixa e deduplicação de enrollment", () => {
    expect(migration).toContain("campaign_status as enum ('draft', 'active', 'paused', 'completed', 'archived')");
    expect(migration).toContain("ACTIVE_TRIGGER_REQUIRES_VERSION");
    expect(migration).toContain("unique (campaign_id, contact_id, entry_key)");
    expect(migration).toContain("CAMPAIGN_NOT_ACCEPTING_ENTRIES");
    expect(migration).toContain("CAMPAIGN_STATUS_TRANSITION_INVALID");
    expect(migration).toContain("durationSeconds')::integer");
    expect(migration).toContain("'window:' || floor(");
  });

  it("fecha ownership composto inclusive em mapas e outbox", () => {
    expect(migration).toContain("outbound_commands_contact_workspace_fk");
    expect(migration).toContain("foreign key (workspace_id, legacy_instagram_user_id)");
    expect(migration).toContain("foreign key (workspace_id, flow_version_id)");
    expect(migration).toContain("foreign key (workspace_id, source_version_id)");
    expect(migration).toContain("workspace_id uuid not null references workspaces(id) on delete restrict,\n  migration_key text not null");
  });

  it("backfill é repetível, reconciliado e mantém o legado flagado", () => {
    expect(migration).toContain("create or replace function run_legacy_domain_backfill()");
    expect(migration).toContain("on conflict (legacy_instagram_user_id) do nothing");
    expect(migration).toContain("GENERIC_DOMAIN_RECONCILIATION_FAILED");
    expect(migration).toContain("legacy_identity_count");
    expect(migration).toContain("legacy_lead_count");
    expect(conversationSource).toContain('isEnabled("legacyGiveawayRuntime"');
  });

  it("converte as cinco respostas e a sequência do sorteio em grafo V1", () => {
    for (const key of ["name", "phone", "city", "neighborhood", "gift_recipient"]) {
      expect(migration).toContain(`'fieldKey','${key}'`);
    }
    expect(migration).toContain("'templateKey', 'legacy_giveaway_v1'");
    expect(migration).toContain("'from','confirmation','to','end'");
  });

  it("aplica opt-out antes de inserir e antes de reenviar a outbox", () => {
    expect(migration).toContain("perform assert_contact_can_receive(p_workspace_id, p_contact_id)");
    expect(migration).toContain("perform assert_contact_can_receive(v_message.workspace_id, v_contact_id)");
    expect(migration).toContain("perform assert_contact_can_receive(v_command.workspace_id, v_command.contact_id)");
    expect(migration).toContain("COMMUNICATION_REACTIVATION_REQUIRES_AUTHORITY");
    expect(migration).toContain("evidence_fingerprint");
  });

  it("arquiva tags sem apagar histórico e bloqueia novas atribuições", () => {
    expect(migration).toContain("archived_at timestamptz");
    expect(migration).toContain("TAG_NOT_FOUND_OR_ARCHIVED");
    expect(migration).toContain("contact_tags_validate");
  });

  it("mantém transação e PL/pgSQL balanceados", () => {
    expect(migration.trimStart().startsWith("begin;")).toBe(true);
    expect(migration.trimEnd().endsWith("commit;")).toBe(true);
    expect(migration.split("$$").length % 2).toBe(1);
  });
});

describe("validação tipada de campos", () => {
  it("aceita os oito tipos válidos", () => {
    expect(validateDomainFieldValue("text", "cliente", { minLength: 2 })).toBe(true);
    expect(validateDomainFieldValue("number", 12.5, { min: 10, max: 20 })).toBe(true);
    expect(validateDomainFieldValue("boolean", false)).toBe(true);
    expect(validateDomainFieldValue("date", "2026-08-11")).toBe(true);
    expect(validateDomainFieldValue("datetime", "2026-08-11T12:00:00.000Z")).toBe(true);
    expect(validateDomainFieldValue("phone", "+5511999999999")).toBe(true);
    expect(validateDomainFieldValue("email", "cliente@example.test")).toBe(true);
    expect(validateDomainFieldValue("url", "https://example.test/path")).toBe(true);
  });

  it("rejeita coerções e valores malformados", () => {
    expect(validateDomainFieldValue("number", "12")).toBe(false);
    expect(validateDomainFieldValue("boolean", "false")).toBe(false);
    expect(validateDomainFieldValue("date", "2026-02-31")).toBe(false);
    expect(validateDomainFieldValue("phone", "11999999999")).toBe(false);
    expect(validateDomainFieldValue("email", "sem-arroba")).toBe(false);
    expect(validateDomainFieldValue("url", "javascript:alert(1)")).toBe(false);
  });
});

describe("policy de comunicação", () => {
  it("bloqueia retry antes do provider e encerra comando", async () => {
    const command: OutboundCommandRecord = {
      id: "command-a",
      workspace_id: "workspace-a",
      contact_id: "contact-a",
      logical_message_key: "message-a",
      command_type: "text",
      ig_account_id: "ig-a",
      recipient_id: "recipient-a",
      comment_id: null,
      body: "Mensagem",
      attempts: 1,
    };
    const store = {
      claim: vi.fn().mockResolvedValueOnce([command]).mockResolvedValue([]),
      markAccepted: vi.fn(),
      markFailed: vi.fn(),
    };
    const provider = { sendText: vi.fn(), sendPrivateReply: vi.fn() };
    const domain = {
      ensureCanSend: vi.fn().mockRejectedValue(
        new AppError("bloqueado", 409, "COMMUNICATION_BLOCKED"),
      ),
    };
    const dispatcher = new OutboundDispatcher(store as never, provider as never, domain as never);

    expect(await dispatcher.runUntilIdle()).toBe(0);
    expect(provider.sendText).not.toHaveBeenCalled();
    expect(store.markFailed).toHaveBeenCalledWith(
      command.id,
      "terminal",
      "bloqueado",
      expect.any(Number),
    );
  });

  it("não permite reativação silenciosa no serviço", async () => {
    const repository = {
      setCommunicationStatus: vi.fn().mockRejectedValue(
        new AppError("authority", 403, "COMMUNICATION_REACTIVATION_REQUIRES_AUTHORITY"),
      ),
    };
    const service = new GenericDomainService(repository as never);
    await expect(service.setCommunicationStatus({
      workspaceId: "workspace-a",
      contactId: "contact-a",
      status: "granted",
      source: "manual",
      actorUserId: "user-a",
    })).rejects.toMatchObject({ code: "COMMUNICATION_REACTIVATION_REQUIRES_AUTHORITY" });
  });
});
