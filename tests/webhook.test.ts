import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";

import { normalizeMetaWebhook } from "../src/services/webhook-normalizer.js";
import { verifyMetaSignature } from "../src/utils/signature.js";

describe("normalizeMetaWebhook", () => {
  it("normaliza comentário no formato changes", () => {
    const events = normalizeMetaWebhook({
      object: "instagram",
      entry: [
        {
          id: "ig-account",
          changes: [
            {
              field: "comments",
              value: { id: "comment-1", text: "SORTEIO" },
            },
          ],
        },
      ],
    });

    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      providerEventId: "comment:comment-1",
      eventType: "comment",
      igAccountId: "ig-account",
    });
  });

  it("normaliza mensagem de Direct", () => {
    const events = normalizeMetaWebhook({
      object: "instagram",
      entry: [
        {
          id: "ig-account",
          messaging: [
            {
              sender: { id: "user-1" },
              recipient: { id: "ig-account" },
              message: { mid: "message-1", text: "Maria" },
            },
          ],
        },
      ],
    });

    expect(events[0]).toMatchObject({
      providerEventId: "message:message-1",
      eventType: "message",
    });
  });
});

describe("verifyMetaSignature", () => {
  it("aceita HMAC SHA-256 correto e rejeita assinatura alterada", () => {
    const body = Buffer.from('{"object":"instagram"}');
    const secret = "app-secret";
    const digest = createHmac("sha256", secret).update(body).digest("hex");
    const signature = `sha256=${digest}`;
    const altered = `sha256=${digest[0] === "0" ? "1" : "0"}${digest.slice(1)}`;

    expect(verifyMetaSignature(body, signature, secret)).toBe(true);
    expect(verifyMetaSignature(body, altered, secret)).toBe(false);
  });
});
