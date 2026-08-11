import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

function migration(name: string) {
  return readFileSync(resolve(process.cwd(), "supabase", "migrations", name), "utf8");
}

const durableQueue = migration("004_durable_queue_and_outbox.sql");
const privateMedia = migration("005_private_media_capture.sql");
const operationalReplay = migration("006_operational_replay.sql");

describe("contratos SQL do Sprint 2", () => {
  it("persiste inbox e referência da fila na mesma função transacional", () => {
    expect(durableQueue).toContain("create table webhook_event_jobs");
    expect(durableQueue).toContain("event_id uuid not null unique references webhook_events(id)");
    expect(durableQueue).toContain("create or replace function enqueue_webhook_events");
    expect(durableQueue).toMatch(/insert into webhook_events[\s\S]+insert into webhook_event_jobs \(event_id\)/);
    const jobTable = durableQueue.match(/create table webhook_event_jobs \([\s\S]*?\n\);/)?.[0];
    expect(jobTable).toBeDefined();
    expect(jobTable).not.toContain("payload jsonb");
    expect(durableQueue).toContain("for update of job skip locked");
  });

  it("mantém comandos de saída idempotentes e não reclama entrega desconhecida", () => {
    expect(durableQueue).toContain("logical_message_key text not null unique");
    expect(durableQueue).toContain("on conflict (logical_message_key) do update");
    expect(durableQueue).toContain("perform ensure_inbound_response_outbox(p_provider_message_id)");
    expect(durableQueue).toContain("when p_failure_kind = 'unknown_delivery' then 'unknown_delivery'");

    const claimFunction = durableQueue.match(
      /create or replace function claim_outbound_commands[\s\S]+?\n\$\$;/,
    )?.[0];
    expect(claimFunction).toBeDefined();
    expect(claimFunction).not.toContain("unknown_delivery");
  });

  it("só conclui o passo de prova depois de toda mídia estar capturada", () => {
    const proofFunction = privateMedia.match(
      /create or replace function record_lead_proof[\s\S]+?\n\$\$;/,
    )?.[0];
    const completionFunction = privateMedia.match(
      /create or replace function complete_media_capture[\s\S]+?\n\$\$;/,
    )?.[0];

    expect(proofFunction).toContain("p_expected_step <> 'proof'::conversation_step");
    expect(proofFunction).toContain("response_ready = false");
    expect(proofFunction).not.toContain("status = 'awaiting_validation'");
    expect(completionFunction).toContain("sibling.capture_status <> 'captured'");
    expect(completionFunction).toContain("status = 'awaiting_validation'");
    expect(completionFunction).toContain("current_step = 'complete'");
    expect(completionFunction).toContain("perform ensure_inbound_response_outbox");
  });

  it("mantém o bucket privado e exige URL assinada pela aplicação", () => {
    expect(privateMedia).toContain("'lead-media'");
    expect(privateMedia).toMatch(/values \([\s\S]*?'lead-media',[\s\S]*?false,/);
    expect(privateMedia).toContain("media_url = null");
    expect(privateMedia).toContain("storage_path = p_storage_path");
  });

  it("replay é bloqueado por estado, exige motivo e audita o operador", () => {
    expect(operationalReplay).toContain("length(trim(p_reason)) < 10");
    expect(operationalReplay).toContain("UNKNOWN_DELIVERY_REQUIRES_FORCE");
    expect(operationalReplay).toContain("and not p_force_unknown_delivery");
    expect(operationalReplay).toContain("insert into operation_audit_log");
    expect(operationalReplay).toContain("jsonb_build_object('previous_status', v_status)");
  });
});

describe("sanidade estrutural das migrations do Sprint 2", () => {
  it.each([
    ["004_durable_queue_and_outbox.sql", durableQueue],
    ["005_private_media_capture.sql", privateMedia],
    ["006_operational_replay.sql", operationalReplay],
  ])("%s possui transação e delimitadores PL/pgSQL balanceados", (_name, sql) => {
    expect(sql.trimStart().startsWith("begin;")).toBe(true);
    expect(sql.trimEnd().endsWith("commit;")).toBe(true);
    expect(sql.split("$$").length % 2).toBe(1);
  });
});
