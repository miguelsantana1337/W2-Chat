import { describe, expect, it, vi } from "vitest";

import { DependencyNotReadyError } from "../src/lib/dependency-not-ready.js";
import { ConversationService } from "../src/services/conversation.service.js";
import type { WebhookEventRecord } from "../src/types/domain.js";

const messageEvent: WebhookEventRecord = {
  id: "00000000-0000-4000-8000-000000000010",
  workspace_id: "00000000-0000-4000-8000-000000000100",
  provider_event_id: "message:dependency-fixture",
  event_type: "message",
  ig_account_id: "ig-account-fixture",
  conversation_key: "ig-account-fixture:ig-user-fixture",
  occurred_at: "2026-01-01T00:00:00.000Z",
  received_at: "2026-01-01T00:00:01.000Z",
  payload_version: 1,
  attempts: 1,
  payload: {
    accountId: "ig-account-fixture",
    messaging: {
      sender: { id: "ig-user-fixture" },
      recipient: { id: "ig-account-fixture" },
      timestamp: 1760000001000,
      message: { mid: "dependency-fixture", text: "Maria" },
    },
  },
};

function settings() {
  return {
    getRuntimeSettings: vi.fn().mockResolvedValue({
      metaIgAccountId: "ig-account-fixture",
    }),
  };
}

describe("dependência entre Private Reply e mensagem imediata", () => {
  it("classifica mensagem como pendente quando o comentário ainda está criando o lead", async () => {
    const leads = {
      upsertInstagramUser: vi.fn().mockResolvedValue({ id: "user-fixture" }),
      findLeadByUserId: vi.fn().mockResolvedValue(null),
      hasPotentialPendingCommentTrigger: vi.fn().mockResolvedValue(true),
    };
    const service = new ConversationService(leads as never, settings() as never);

    await expect(service.process(messageEvent)).rejects.toBeInstanceOf(DependencyNotReadyError);
    expect(leads.hasPotentialPendingCommentTrigger).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000100",
      "ig-account-fixture",
      "ig-user-fixture",
    );
  });

  it("reavalia a mesma mensagem depois que o lead aparece", async () => {
    const lead = {
      id: "lead-fixture",
      current_step: "name",
      status: "collecting",
    };
    const leads = {
      upsertInstagramUser: vi.fn().mockResolvedValue({ id: "user-fixture" }),
      findLeadByUserId: vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce(lead),
      hasPotentialPendingCommentTrigger: vi.fn().mockResolvedValue(true),
      getInboundMessage: vi.fn().mockResolvedValue({ responded_at: "2026-01-01T00:00:02.000Z" }),
    };
    const service = new ConversationService(leads as never, settings() as never);

    await expect(service.process(messageEvent)).rejects.toBeInstanceOf(DependencyNotReadyError);
    await expect(service.process(messageEvent)).resolves.toBeUndefined();
    expect(leads.findLeadByUserId).toHaveBeenCalledTimes(2);
    expect(leads.getInboundMessage).toHaveBeenCalledWith(
      "00000000-0000-4000-8000-000000000100",
      "dependency-fixture",
    );
  });

  it("ignora com motivo uma mensagem sem lead e sem comentário relacionado", async () => {
    const leads = {
      upsertInstagramUser: vi.fn().mockResolvedValue({ id: "user-fixture" }),
      findLeadByUserId: vi.fn().mockResolvedValue(null),
      hasPotentialPendingCommentTrigger: vi.fn().mockResolvedValue(false),
    };
    const service = new ConversationService(leads as never, settings() as never);

    await expect(service.process(messageEvent)).resolves.toBeUndefined();
  });
});
