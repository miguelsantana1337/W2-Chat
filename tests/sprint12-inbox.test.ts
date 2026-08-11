import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/015_human_inbox.sql"), "utf8");
const repository = readFileSync(resolve(process.cwd(), "src/repositories/inbox.repository.ts"), "utf8");
const service = readFileSync(resolve(process.cwd(), "src/services/inbox.service.ts"), "utf8");
const routes = readFileSync(resolve(process.cwd(), "src/routes/inbox.routes.ts"), "utf8");
const page = readFileSync(resolve(process.cwd(), "web/src/components/InboxPage.tsx"), "utf8");

describe("inbox humano", () => {
  it("lista priorizada usa cursor estável, filtros e não lidas reconciliadas", () => {
    expect(migration).toContain("(c.last_message_at,c.id) < (p_cursor_at,p_cursor_id)");
    for (const filter of ["p_status", "p_unassigned", "p_assigned_to", "p_tag_id", "p_from", "p_to"]) expect(migration).toContain(filter);
    expect(migration).toContain("conversation_reads");
    expect(migration).toContain("'unread_count'");
    expect(migration).not.toContain("messages_inbound");
  });

  it("normaliza inbound e outbox em um transcript canônico sem duplicidade", () => {
    expect(migration).toContain("inbound_messages_normalize_inbox");
    expect(migration).toContain("outbound_commands_normalize_inbox");
    expect(migration).toContain("messages_provider_id_idx");
    expect(migration).toContain("messages_logical_key_idx");
    expect(migration).toContain("sync_inbox_outbound_status");
    expect(repository).toContain('kind: "message"');
    expect(repository).toContain('kind: "note"');
    expect(repository).toContain('kind: "system"');
  });

  it("mídia privada só expõe id e usa rota assinada existente", () => {
    expect(repository).toContain('select("id,provider_message_id,media_type,capture_status,storage_path")');
    expect(repository).not.toContain("media_url");
    expect(page).toContain("api.mediaAccess(item.media.id)");
    expect(page).toContain("Abrir mídia privada");
  });

  it("atribuição e controle usam revisão otimista, ator, before/after e command idempotente", () => {
    expect(migration).toContain("CONVERSATION_REVISION_CONFLICT");
    expect(migration).toContain("ASSIGNEE_NOT_ELIGIBLE");
    expect(migration).toContain("previous_value");
    expect(migration).toContain("new_value");
    expect(migration).toContain("and command_id = p_command_id");
    expect(repository).toContain("CONVERSATION_REVISION_CONFLICT");
  });

  it("nota interna é append-only e nunca entra na outbox", () => {
    expect(migration).toContain("conversation_notes_immutable");
    const noteBody = repository.slice(repository.indexOf("async addNote"), repository.indexOf("async policyDecision"));
    expect(noteBody).toContain('from("conversation_notes")');
    expect(noteBody).not.toContain("outbound_commands");
    expect(routes).toContain('/conversations/:id/notes');
  });

  it("resposta humana faz policy check duplo, render estrito e mesma outbox idempotente", () => {
    expect(service).toContain("policyDecision");
    expect(service).toContain('missing: "fail"');
    expect(migration).toContain("evaluate_instagram_outbound_policy");
    expect(migration).toContain("insert into outbound_commands");
    expect(migration).toContain("p_logical_message_key");
    expect(page).toContain("Enviar pela outbox");
    expect(page).toContain("commandId");
  });

  it("handoff e respostas rápidas cobrem pausa, retomada, busca, edição e arquivamento", () => {
    expect(service).toContain('action: "continue" | "end" | "start_flow"');
    expect(service).toContain("resumeHandoff");
    expect(service).toContain("attachExecution");
    expect(migration).toContain("paused_by_human");
    expect(migration).toContain("unique (workspace_id, shortcut)");
    for (const label of ["Automação pausada", "Continuar", "Encerrar", "Novo fluxo", "Buscar resposta rápida", "Arquivar"]) {
      expect(page).toContain(label);
    }
    expect(routes).toContain('requireWorkspacePermission("settings.manage")');
  });
});
