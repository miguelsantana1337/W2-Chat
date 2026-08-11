import pino from "pino";
import { describe, expect, it } from "vitest";

import {
  LOGGER_REDACTION_CENSOR,
  LOGGER_REDACT_PATHS,
} from "../src/lib/logger-redaction.js";
import { resolveRequestId } from "../src/lib/request-context.js";

describe("observabilidade segura", () => {
  it("preserva request ID válido e substitui entrada insegura", () => {
    expect(resolveRequestId("request-fixture-001")).toBe("request-fixture-001");
    expect(resolveRequestId("curto")).toMatch(/^[0-9a-f-]{36}$/);
    expect(resolveRequestId("invalid\nheader-value")).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("redige valores secretos sentinela", () => {
    const chunks: string[] = [];
    const destination = { write: (chunk: string) => chunks.push(chunk) };
    const testLogger = pino(
      {
        redact: {
          paths: [...LOGGER_REDACT_PATHS],
          censor: LOGGER_REDACTION_CENSOR,
        },
      },
      destination,
    );
    const sentinel = "SENTINEL_SECRET_MUST_NOT_LEAK";

    testLogger.info({
      req: {
        headers: {
          authorization: sentinel,
          cookie: sentinel,
          "x-hub-signature-256": sentinel,
        },
      },
      settings: { metaAccessToken: sentinel, metaAppSecret: sentinel },
      token: sentinel,
    });

    const output = chunks.join("");
    expect(output).not.toContain(sentinel);
    expect(output).toContain(LOGGER_REDACTION_CENSOR);
  });
});
