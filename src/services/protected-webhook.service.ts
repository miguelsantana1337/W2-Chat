import type { RuntimeWebhookExecutor } from "../flow/runtime.js";
import { executeProtectedWebhook } from "../flow/safe-webhook.js";
import { renderTemplate, type RuntimeVariableContext } from "../flow/variables.js";
import type { IntegrationCredentialRepository } from "../repositories/integration-credential.repository.js";

function renderValue(value: unknown, variables: RuntimeVariableContext): unknown {
  if (typeof value === "string") return renderTemplate({ template: value, variables, missing: "fail" }).text;
  if (Array.isArray(value)) return value.map((item) => renderValue(item, variables));
  if (typeof value === "object" && value !== null) {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, renderValue(item, variables)]));
  }
  return value;
}

export class ProtectedWebhookService implements RuntimeWebhookExecutor {
  constructor(private readonly credentials: IntegrationCredentialRepository) {}

  async execute(input: Parameters<RuntimeWebhookExecutor["execute"]>[0]) {
    const secretHeaders = await this.credentials.secretHeaders(input.workspaceId, input.config.credentialId);
    return executeProtectedWebhook({
      url: input.config.url,
      method: input.config.method,
      headers: Object.fromEntries(Object.entries(input.config.headers).map(([key, value]) => [
        key, renderTemplate({ template: value, variables: input.variables, missing: "fail" }).text,
      ])),
      secretHeaders,
      body: input.config.bodyTemplate ? renderValue(input.config.bodyTemplate, input.variables) : undefined,
      timeoutMs: input.config.timeoutMs,
      maxResponseBytes: input.config.maxResponseBytes,
      idempotencyKey: input.idempotencyKey,
      maxRedirects: 2,
      mappings: input.config.mappings,
    });
  }
}
