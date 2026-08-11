import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { DependencyNotReadyError } from "../src/lib/dependency-not-ready.js";
import { WebhookWorker } from "../src/services/webhook-worker.js";
import type { WebhookEventRecord } from "../src/types/domain.js";

function event(overrides: Partial<WebhookEventRecord> = {}): WebhookEventRecord {
  return {
    id: "00000000-0000-4000-8000-000000000001",
    workspace_id: "00000000-0000-4000-8000-000000000100",
    provider_event_id: "message:fixture-001",
    event_type: "message",
    ig_account_id: "ig-account-fixture",
    conversation_key: "ig-account-fixture:contact-fixture-001",
    occurred_at: "2026-01-01T00:00:00.000Z",
    received_at: "2026-01-01T00:00:01.000Z",
    payload_version: 1,
    payload: {},
    attempts: 1,
    ...overrides,
  };
}

function storeFor(events: WebhookEventRecord[], lockResult = true) {
  let claimed = false;
  const calls = {
    processed: [] as string[],
    failed: [] as string[],
    dependency: [] as string[],
    deferred: [] as string[],
    released: [] as string[],
  };
  return {
    calls,
    store: {
      claim: async () => {
        if (claimed) return [];
        claimed = true;
        return events;
      },
      markProcessed: async (id: string) => {
        calls.processed.push(id);
      },
      markFailed: async (id: string) => {
        calls.failed.push(id);
      },
      markDependencyNotReady: async (id: string) => {
        calls.dependency.push(id);
      },
      tryAcquireConversationLock: async () => lockResult,
      releaseConversationLock: async (_workspaceId: string, _key: string, id: string) => {
        calls.released.push(id);
      },
      deferForConversationLock: async (id: string) => {
        calls.deferred.push(id);
      },
    },
  };
}

describe("ordering e concorrência do worker", () => {
  it("processa conversas diferentes em paralelo", async () => {
    const first = event();
    const second = event({
      id: "00000000-0000-4000-8000-000000000002",
      provider_event_id: "message:fixture-002",
      conversation_key: "ig-account-fixture:contact-fixture-002",
    });
    const { store, calls } = storeFor([first, second]);
    let active = 0;
    let maxActive = 0;
    const processor = {
      process: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        await new Promise((resolvePromise) => setImmediate(resolvePromise));
        active -= 1;
      },
    };

    const processed = await new WebhookWorker(store, processor).runUntilIdle();

    expect(processed).toBe(2);
    expect(maxActive).toBe(2);
    expect(calls.processed).toEqual([first.id, second.id]);
    expect(calls.released).toHaveLength(2);
  });

  it("adia sem consumir tentativa quando outra Function possui a conversa", async () => {
    const current = event();
    const { store, calls } = storeFor([current], false);
    let processingCalls = 0;
    const worker = new WebhookWorker(store, {
      process: async () => {
        processingCalls += 1;
      },
    });

    expect(await worker.runUntilIdle()).toBe(0);
    expect(processingCalls).toBe(0);
    expect(calls.deferred).toEqual([current.id]);
    expect(calls.released).toEqual([]);
  });

  it("classifica dependência pendente separadamente de falha genérica", async () => {
    const current = event();
    const { store, calls } = storeFor([current]);
    const worker = new WebhookWorker(store, {
      process: async () => {
        throw new DependencyNotReadyError();
      },
    });

    expect(await worker.runUntilIdle()).toBe(0);
    expect(calls.dependency).toEqual([current.id]);
    expect(calls.failed).toEqual([]);
    expect(calls.released).toEqual([current.id]);
  });

  it("registra falha genérica e sempre libera o lease", async () => {
    const current = event();
    const { store, calls } = storeFor([current]);
    const worker = new WebhookWorker(store, {
      process: async () => {
        throw new Error("fixture failure");
      },
    });

    expect(await worker.runUntilIdle()).toBe(0);
    expect(calls.failed).toEqual([current.id]);
    expect(calls.released).toEqual([current.id]);
  });
});

describe("contrato SQL de concorrência", () => {
  const migration = readFileSync(
    resolve(process.cwd(), "supabase", "migrations", "003_conversation_ordering.sql"),
    "utf8",
  );

  it("seleciona o evento mais antigo e usa lease com expiração", () => {
    expect(migration).toContain("earlier.occurred_at");
    expect(migration).toContain("event.occurred_at");
    expect(migration).toContain("webhook_conversation_locks.locked_until <= now()");
    expect(migration).toContain("for update skip locked");
  });

  it("verifica o passo esperado dentro da transação", () => {
    expect(migration).toContain("for update;");
    expect(migration).toContain("v_current_step <> p_expected_step");
    expect(migration).toContain("STEP_CONFLICT");
    expect(migration).toContain("where id = p_lead_id and current_step = p_expected_step");
  });
});
