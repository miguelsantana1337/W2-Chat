import { lookup } from "node:dns/promises";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

import { AppError } from "../lib/app-error.js";

interface HttpResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

export interface ProtectedWebhookInput {
  url: string;
  method: "GET" | "POST" | "PUT" | "PATCH";
  headers?: Record<string, string>;
  secretHeaders?: Record<string, string>;
  body?: unknown;
  timeoutMs: number;
  maxResponseBytes: number;
  idempotencyKey: string;
  maxRedirects?: number;
}

function blockedIpv4(address: string) {
  const parts = address.split(".").map(Number);
  const [a, b] = parts;
  if (parts.length !== 4 || a === undefined || b === undefined) return true;
  return a === 0 || a === 10 || a === 127 || a >= 224
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && (b === 0 || b === 168))
    || (a === 198 && (b === 18 || b === 19));
}

export function isPublicAddress(address: string) {
  const family = isIP(address);
  if (family === 4) return !blockedIpv4(address);
  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith("::ffff:")) return isPublicAddress(normalized.slice(7));
    return normalized !== "::" && normalized !== "::1"
      && !normalized.startsWith("fc") && !normalized.startsWith("fd")
      && !/^fe[89ab]/.test(normalized) && !normalized.startsWith("ff")
      && !normalized.startsWith("2001:db8:");
  }
  return false;
}

export async function resolvePublicEndpoint(urlValue: string) {
  const url = new URL(urlValue);
  if (url.protocol !== "https:" || url.username || url.password) {
    throw new AppError("Webhook exige HTTPS sem credenciais na URL.", 400, "WEBHOOK_URL_BLOCKED");
  }
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".local")) {
    throw new AppError("Host local não é permitido.", 400, "WEBHOOK_URL_BLOCKED");
  }
  const addresses = isIP(hostname)
    ? [{ address: hostname, family: isIP(hostname) }]
    : await lookup(hostname, { all: true, verbatim: true });
  if (addresses.length === 0 || addresses.some((candidate) => !isPublicAddress(candidate.address))) {
    throw new AppError("Webhook resolve para rede não pública.", 400, "WEBHOOK_URL_BLOCKED");
  }
  return { url, address: addresses.map((candidate) => candidate.address).sort()[0]! };
}

async function pinnedRequest(input: ProtectedWebhookInput, targetUrl: string): Promise<HttpResult> {
  const { url, address } = await resolvePublicEndpoint(targetUrl);
  const body = input.body === undefined || input.method === "GET" ? undefined : Buffer.from(JSON.stringify(input.body));
  return new Promise((resolve, reject) => {
    const request = httpsRequest(url, {
      method: input.method,
      headers: {
        accept: "application/json",
        ...(body ? { "content-type": "application/json", "content-length": String(body.byteLength) } : {}),
        ...(input.headers ?? {}),
        ...(input.secretHeaders ?? {}),
        "idempotency-key": input.idempotencyKey,
      },
      servername: url.hostname,
      lookup: (_hostname, _options, callback) => callback(null, address, isIP(address) as 4 | 6),
      timeout: input.timeoutMs,
    }, (response) => {
      const chunks: Buffer[] = [];
      let size = 0;
      response.on("data", (chunk: Buffer) => {
        size += chunk.byteLength;
        if (size > input.maxResponseBytes) {
          request.destroy(new AppError("Resposta excede o limite.", 422, "WEBHOOK_RESPONSE_TOO_LARGE"));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve({
        status: response.statusCode ?? 0,
        headers: response.headers,
        body: Buffer.concat(chunks),
      }));
    });
    request.on("timeout", () => request.destroy(new AppError("Webhook excedeu o timeout.", 504, "WEBHOOK_TIMEOUT")));
    request.on("error", reject);
    if (body) request.write(body);
    request.end();
  });
}

function jsonPathValue(value: unknown, path: string) {
  return path.slice(2).split(".").reduce<unknown>((current, key) => {
    if (typeof current !== "object" || current === null || Array.isArray(current)) return undefined;
    return (current as Record<string, unknown>)[key];
  }, value);
}

export async function executeProtectedWebhook(input: ProtectedWebhookInput & {
  mappings: Array<{ jsonPath: string; saveTo: string; type: string }>;
}) {
  let current = input.url;
  const maxRedirects = input.maxRedirects ?? 2;
  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const response = await pinnedRequest(input, current);
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.location;
      if (!location || Array.isArray(location) || redirect === maxRedirects) {
        throw new AppError("Redirecionamento inseguro ou excessivo.", 422, "WEBHOOK_REDIRECT_BLOCKED");
      }
      current = new URL(location, current).toString();
      continue;
    }
    const contentType = String(response.headers["content-type"] ?? "").toLowerCase();
    if (!contentType.includes("application/json")) {
      throw new AppError("Webhook deve responder JSON.", 422, "WEBHOOK_RESPONSE_TYPE_INVALID");
    }
    let parsed: unknown;
    try { parsed = JSON.parse(response.body.toString("utf8")); }
    catch { throw new AppError("Resposta JSON inválida.", 422, "WEBHOOK_RESPONSE_JSON_INVALID"); }
    const output = Object.fromEntries(input.mappings.map((mapping) => [mapping.saveTo, jsonPathValue(parsed, mapping.jsonPath)]));
    return { ok: response.status >= 200 && response.status < 300, status: response.status, output, bytes: response.body.byteLength };
  }
  throw new AppError("Redirecionamento bloqueado.", 422, "WEBHOOK_REDIRECT_BLOCKED");
}
