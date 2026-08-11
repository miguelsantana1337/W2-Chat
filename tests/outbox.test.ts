import { describe, expect, it } from "vitest";

import { AppError } from "../src/lib/app-error.js";
import { OutboundDispatcher } from "../src/services/outbound-dispatcher.js";
import type { OutboundCommandRecord } from "../src/types/domain.js";

function command(overrides: Partial<OutboundCommandRecord> = {}): OutboundCommandRecord {
  return {
    id: "00000000-0000-4000-8000-000000000020",
    workspace_id: "00000000-0000-4000-8000-000000000100",
    contact_id: null,
    logical_message_key: "inbound_response:fixture-message",
    command_type: "text",
    ig_account_id: "ig-account-fixture",
    recipient_id: "ig-user-fixture",
    comment_id: null,
    body: "Mensagem sintética",
    attempts: 1,
    ...overrides,
  };
}

function storeFor(current: OutboundCommandRecord) {
  let claimed = false;
  const calls = {
    accepted: [] as Array<[string, string, string]>,
    failed: [] as Array<[string, string, string, number]>,
  };
  return {
    calls,
    store: {
      claim: async () => {
        if (claimed) return [];
        claimed = true;
        return [current];
      },
      markAccepted: async (id: string, recipientId: string, messageId: string) => {
        calls.accepted.push([id, recipientId, messageId]);
      },
      markFailed: async (id: string, kind: string, message: string, maxAttempts: number) => {
        calls.failed.push([id, kind, message, maxAttempts]);
      },
    },
  };
}

describe("transactional outbox dispatcher", () => {
  it("conclui comando somente depois da aceitação do provider", async () => {
    const current = command();
    const { store, calls } = storeFor(current);
    const provider = {
      sendText: async () => ({ recipient_id: "ig-user-fixture", message_id: "sent-fixture" }),
      sendPrivateReply: async () => ({
        recipient_id: "ig-user-fixture",
        message_id: "private-fixture",
      }),
    };

    expect(await new OutboundDispatcher(store as never, provider).runUntilIdle()).toBe(1);
    expect(calls.accepted).toEqual([[current.id, "ig-user-fixture", "sent-fixture"]]);
    expect(calls.failed).toEqual([]);
  });

  it("classifica 429 e 5xx como recuperáveis", async () => {
    for (const status of [429, 503]) {
      const current = command({ id: `00000000-0000-4000-8000-000000000${status === 429 ? 21 : 22}` });
      const { store, calls } = storeFor(current);
      const provider = {
        sendText: async () => {
          throw new AppError("Meta indisponível", 502, "META_API_ERROR", { status });
        },
        sendPrivateReply: async () => ({ recipient_id: "unused", message_id: "unused" }),
      };

      expect(await new OutboundDispatcher(store as never, provider).runUntilIdle()).toBe(0);
      expect(calls.failed[0]?.[1]).toBe("retryable");
    }
  });

  it("não reenvia cegamente quando a entrega é desconhecida", async () => {
    const current = command();
    const { store, calls } = storeFor(current);
    const provider = {
      sendText: async () => {
        throw new AppError("Conexão interrompida", 502, "META_NETWORK_ERROR");
      },
      sendPrivateReply: async () => ({ recipient_id: "unused", message_id: "unused" }),
    };

    expect(await new OutboundDispatcher(store as never, provider).runUntilIdle()).toBe(0);
    expect(calls.failed[0]?.[1]).toBe("unknown_delivery");
  });

  it("classifica rejeição 4xx definitiva como terminal", async () => {
    const current = command();
    const { store, calls } = storeFor(current);
    const provider = {
      sendText: async () => {
        throw new AppError("Rejeitada", 502, "META_API_ERROR", { status: 400 });
      },
      sendPrivateReply: async () => ({ recipient_id: "unused", message_id: "unused" }),
    };

    expect(await new OutboundDispatcher(store as never, provider).runUntilIdle()).toBe(0);
    expect(calls.failed[0]?.[1]).toBe("terminal");
  });
});
