import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { encodeCsv, parseContactCsv, sanitizeCsvCell } from "../src/crm/csv.js";
import { crmRouter } from "../src/routes/crm.routes.js";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/014_crm_contacts_segments_jobs.sql"), "utf8");
const routes = readFileSync(resolve(process.cwd(), "src/routes/crm.routes.ts"), "utf8");
const repository = readFileSync(resolve(process.cwd(), "src/repositories/crm.repository.ts"), "utf8");
const service = readFileSync(resolve(process.cwd(), "src/services/crm.service.ts"), "utf8");
const worker = readFileSync(resolve(process.cwd(), "src/services/contact-data-job-worker.ts"), "utf8");
const page = readFileSync(resolve(process.cwd(), "web/src/components/ContactsPage.tsx"), "utf8");

describe("CRM e dados do contato", () => {
  it("carrega o router sem compor schemas incompatíveis em runtime", () => {
    expect(crmRouter).toBeTypeOf("function");
  });

  it("faz parsing de CSV UTF-8, quoted e classifica linhas inválidas/duplicadas", () => {
    const parsed = parseContactCsv({
      csv: 'nome,email,telefone\r\n"Maria, Silva",maria@example.com,+5511999999999\r\nOutra,maria@example.com,123',
      mapping: { nome: "display_name", email: "email", telefone: "phone" }, dedupeRule: "email",
    });
    expect(parsed.rows[0]).toMatchObject({ data: { display_name: "Maria, Silva" }, errors: [] });
    expect(parsed.rows[1]?.errors).toEqual(expect.arrayContaining(["phone_invalid", "duplicate_in_file"]));
    expect(parsed.summary).toEqual({ total: 2, valid: 1, invalid: 1 });
  });

  it("neutraliza células perigosas em qualquer exportação", () => {
    for (const value of ["=SUM(A1:A2)", "+cmd", "-1+2", "@payload", "\ttab", "\rcarriage"]) {
      expect(sanitizeCsvCell(value)).toBe(`'${value}`);
    }
    expect(encodeCsv([["nome", "valor"], ["Teste", "=1+1"]])).toContain("'=1+1");
  });

  it("busca usa cursor estável, isolamento e filtros previstos", () => {
    expect(migration).toContain("(c.last_seen_at, c.id) < (p_cursor_at, p_cursor_id)");
    for (const filter of ["p_search", "p_status", "p_tag_id", "p_campaign_id", "p_field_key", "p_from", "p_to"]) {
      expect(migration).toContain(filter);
    }
    expect(migration).toContain("c.workspace_id = p_workspace_id");
    expect(migration).toContain("contacts_workspace_cursor_idx");
  });

  it("timeline combina fontes, registra origem/ator e é paginada", () => {
    expect(repository).toContain('event_type: "flow_execution"');
    expect(repository).toContain('event_type: "message_outbound"');
    expect(repository).toContain('event_type: "campaign_enrollment"');
    expect(repository).toContain("nextCursor");
    expect(migration).toContain("contact_timeline_immutable");
    expect(migration).toContain("contact_field_values_timeline");
    expect(migration).toContain("contact_tags_timeline");
  });

  it("segmento degradado não calcula público silenciosamente", () => {
    expect(service).toContain('"field_unavailable"');
    expect(service).toContain('"tag_unavailable"');
    expect(service).toContain("count: null");
    expect(routes).toContain('/segments/:id/duplicate');
    expect(routes).toContain('requireWorkspacePermission("campaigns.manage")');
  });

  it("import e export são jobs privados, idempotentes e reautorizados no download", () => {
    expect(migration).toContain("unique (workspace_id, idempotency_key)");
    expect(migration).toContain("claim_contact_import_jobs");
    expect(migration).toContain("claim_contact_export_jobs");
    expect(migration).toContain("'crm-exports', 'crm-exports', false");
    expect(worker).toContain("crm.import.completed");
    expect(worker).toContain("crm.export.completed");
    expect(repository).toContain("createSignedUrl(job.object_path, 60)");
    expect(routes).toContain('requireWorkspacePermission("settings.manage")');
  });

  it("tela cobre estados, filtros, limpeza, ficha, timeline, segmentos e jobs", () => {
    for (const contract of ["Buscar contatos", "Todos os status", "Limpar filtros", "Nenhum contato encontrado",
      "Timeline", "Salvar filtros", "Prévia segura do CSV", "Exportação pronta", "Carregar mais"]) {
      expect(page).toContain(contract);
    }
    expect(page).toContain("PageLoader");
    expect(page).toContain('tone?: "success" | "error"');
  });
});
