import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const ALLOWED_MIME_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);

export class MediaCaptureError extends Error {
  constructor(
    message: string,
    public readonly code: string,
    public readonly retryable: boolean,
  ) {
    super(message);
    this.name = "MediaCaptureError";
  }
}

type LookupAddress = { address: string; family: number };

interface DownloadOptions {
  fetchImpl?: typeof fetch;
  lookupImpl?: (hostname: string) => Promise<LookupAddress[]>;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  allowedHostSuffixes?: string[];
}

function isBlockedIpv4(address: string) {
  const parts = address.split(".").map(Number);
  const [a = 0, b = 0] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 0 || b === 168)) ||
    (a === 198 && (b === 18 || b === 19 || b === 51)) ||
    (a === 203 && b === 0) ||
    a >= 224
  );
}

function isBlockedIp(address: string) {
  const family = isIP(address);
  if (family === 4) return isBlockedIpv4(address);
  if (family !== 6) return true;

  const normalized = address.toLowerCase();
  if (normalized.startsWith("::ffff:")) {
    return isBlockedIpv4(normalized.slice("::ffff:".length));
  }
  return (
    normalized === "::" ||
    normalized === "::1" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb") ||
    normalized.startsWith("2001:db8")
  );
}

async function defaultLookup(hostname: string) {
  return lookup(hostname, { all: true, verbatim: true });
}

async function assertPublicHttpsUrl(
  rawUrl: string,
  lookupImpl: NonNullable<DownloadOptions["lookupImpl"]>,
  allowedHostSuffixes: string[],
) {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new MediaCaptureError("URL de mídia inválida", "MEDIA_INVALID_URL", false);
  }
  if (url.protocol !== "https:" || url.username || url.password || url.port) {
    throw new MediaCaptureError("URL de mídia não permitida", "MEDIA_UNSAFE_URL", false);
  }
  const hostname = url.hostname.toLowerCase();
  const allowedHost = allowedHostSuffixes.some((suffix) =>
    suffix.startsWith(".") ? hostname.endsWith(suffix) : hostname === suffix
  );
  if (!allowedHost) {
    throw new MediaCaptureError("Host de mídia fora da allowlist", "MEDIA_HOST_BLOCKED", false);
  }

  let addresses: LookupAddress[];
  try {
    addresses = await lookupImpl(url.hostname);
  } catch {
    throw new MediaCaptureError("Host da mídia indisponível", "MEDIA_DNS_ERROR", true);
  }
  if (addresses.length === 0 || addresses.some(({ address }) => isBlockedIp(address))) {
    throw new MediaCaptureError("Destino de mídia bloqueado", "MEDIA_SSRF_BLOCKED", false);
  }
  return url;
}

function detectedMimeType(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) return "image/png";
  const header = new TextDecoder().decode(bytes.slice(0, 12));
  if (header.startsWith("RIFF") && header.slice(8, 12) === "WEBP") return "image/webp";
  return undefined;
}

async function readLimited(response: Response, maxBytes: number) {
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > maxBytes) {
    throw new MediaCaptureError("Mídia excede o tamanho permitido", "MEDIA_TOO_LARGE", false);
  }
  if (!response.body) {
    throw new MediaCaptureError("Resposta de mídia vazia", "MEDIA_EMPTY", true);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new MediaCaptureError("Mídia excede o tamanho permitido", "MEDIA_TOO_LARGE", false);
    }
    chunks.push(value);
  }

  const result = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    result.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return result;
}

export async function downloadPrivateImage(sourceUrl: string, options: DownloadOptions = {}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const lookupImpl = options.lookupImpl ?? defaultLookup;
  const maxBytes = options.maxBytes ?? 10 * 1024 * 1024;
  const timeoutMs = options.timeoutMs ?? 15_000;
  const maxRedirects = options.maxRedirects ?? 3;
  const allowedHostSuffixes = options.allowedHostSuffixes ?? [
    ".fbcdn.net",
    ".fbsbx.com",
    ".cdninstagram.com",
    "lookaside.instagram.com",
  ];
  let currentUrl = sourceUrl;

  for (let redirect = 0; redirect <= maxRedirects; redirect += 1) {
    const validated = await assertPublicHttpsUrl(currentUrl, lookupImpl, allowedHostSuffixes);
    let response: Response;
    try {
      response = await fetchImpl(validated, {
        redirect: "manual",
        signal: AbortSignal.timeout(timeoutMs),
        headers: { "User-Agent": "W2-Chat-Media-Capture/1.0" },
      });
    } catch {
      throw new MediaCaptureError("Falha ao baixar mídia", "MEDIA_NETWORK_ERROR", true);
    }

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      if (!location || redirect === maxRedirects) {
        throw new MediaCaptureError("Redirect de mídia inválido", "MEDIA_REDIRECT_ERROR", false);
      }
      currentUrl = new URL(location, validated).toString();
      continue;
    }
    if (!response.ok) {
      throw new MediaCaptureError(
        "Origem da mídia rejeitou o download",
        `MEDIA_HTTP_${response.status}`,
        response.status === 408 || response.status === 429 || response.status >= 500,
      );
    }

    const headerMime = response.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase();
    if (!headerMime || !ALLOWED_MIME_TYPES.has(headerMime)) {
      throw new MediaCaptureError("Tipo de mídia não permitido", "MEDIA_UNSUPPORTED_TYPE", false);
    }
    const bytes = await readLimited(response, maxBytes);
    const actualMime = detectedMimeType(bytes);
    if (!actualMime || actualMime !== headerMime) {
      throw new MediaCaptureError("Conteúdo da mídia diverge do tipo declarado", "MEDIA_TYPE_MISMATCH", false);
    }
    return { bytes, mimeType: actualMime, sizeBytes: bytes.byteLength };
  }

  throw new MediaCaptureError("Redirect de mídia excedido", "MEDIA_REDIRECT_ERROR", false);
}
