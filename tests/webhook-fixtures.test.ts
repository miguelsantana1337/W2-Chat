import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import {
  NORMALIZED_WEBHOOK_VERSION,
  normalizeMetaWebhook,
} from "../src/services/webhook-normalizer.js";
import type { MetaWebhookBody } from "../src/types/meta.js";

function fixture(name: string) {
  const file = resolve(process.cwd(), "tests", "fixtures", "meta", `${name}.json`);
  return JSON.parse(readFileSync(file, "utf8")) as MetaWebhookBody;
}

describe("fixtures contratuais da Meta", () => {
  it.each([
    ["comment", "comment:comment_fixture_001", "comment"],
    ["message", "message:message_fixture_001", "message"],
    ["image", "message:message_fixture_image_001", "message"],
    ["echo", "message:message_fixture_echo_001", "message"],
    ["postback", "postback:postback_fixture_001", "postback"],
    ["unknown", expect.stringMatching(/^future_fixture_event:/), "future_fixture_event"],
  ])("normaliza %s com contrato versionado", (name, eventId, eventType) => {
    const events = normalizeMetaWebhook(fixture(name));

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      providerEventId: eventId,
      eventType,
      igAccountId: "ig_account_fixture_001",
      payload: { schemaVersion: NORMALIZED_WEBHOOK_VERSION },
    });
  });

  it("preserva a mesma chave idempotente em entrega duplicada", () => {
    const events = normalizeMetaWebhook(fixture("duplicate"));

    expect(events).toHaveLength(2);
    expect(events[0]?.providerEventId).toBe("message:message_fixture_duplicate_001");
    expect(events[1]?.providerEventId).toBe(events[0]?.providerEventId);
  });

  it("preserva horário do provedor e horário de recebimento separadamente", () => {
    const receivedAt = new Date("2026-08-11T12:00:00.000Z");
    const [message] = normalizeMetaWebhook(fixture("message"), receivedAt);
    const [comment] = normalizeMetaWebhook(fixture("comment"), receivedAt);

    expect(message).toMatchObject({
      occurredAt: "2025-10-09T08:53:21.000Z",
      receivedAt: receivedAt.toISOString(),
      payloadVersion: NORMALIZED_WEBHOOK_VERSION,
      conversationKey: "ig_account_fixture_001:ig_user_fixture_001",
    });
    expect(comment).toMatchObject({
      occurredAt: "2025-10-09T08:53:20.000Z",
      receivedAt: receivedAt.toISOString(),
      conversationKey: "ig_account_fixture_001:ig_user_fixture_001",
    });
  });

  it("usa receivedAt como fallback diagnosticável para timestamp inválido", () => {
    const receivedAt = new Date("2026-08-11T12:00:00.000Z");
    const [normalized] = normalizeMetaWebhook(
      {
        object: "instagram",
        entry: [
          {
            id: "ig_account_fixture_001",
            messaging: [
              {
                sender: { id: "ig_user_fixture_001" },
                message: { mid: "message_fixture_no_time" },
              },
            ],
          },
        ],
      },
      receivedAt,
    );

    expect(normalized?.occurredAt).toBe(receivedAt.toISOString());
    expect(normalized?.payload).toMatchObject({ timestampSource: "received_at_fallback" });
  });

  it("não contém marcadores comuns de credencial ou dado real", () => {
    const serialized = ["comment", "message", "image", "echo", "postback", "duplicate", "unknown"]
      .map((name) => JSON.stringify(fixture(name)))
      .join("\n");

    expect(serialized).not.toMatch(/access[_-]?token|app[_-]?secret|authorization|bearer\s/i);
    expect(serialized).not.toMatch(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/);
    expect(serialized).not.toMatch(/(?:whatsapp|phone|telefone|cookie|password)/i);
    expect(serialized).not.toContain("instagram.com/");
  });
});
