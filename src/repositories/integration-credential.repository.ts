import { createHash } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import { decryptSecret, encryptSecret } from "../utils/encryption.js";

const forbiddenHeaders = new Set([
  "host", "content-length", "connection", "transfer-encoding", "idempotency-key",
  "x-forwarded-for", "x-forwarded-host", "forwarded",
]);

function safeHeaders(headers: Record<string, string>) {
  const entries = Object.entries(headers);
  if (entries.length > 20) throw new AppError("Máximo de 20 headers.", 400, "CREDENTIAL_HEADERS_LIMIT");
  for (const [name, value] of entries) {
    if (!/^[A-Za-z0-9-]{1,80}$/.test(name) || forbiddenHeaders.has(name.toLowerCase()) || value.length > 2_000) {
      throw new AppError("Header secreto inválido.", 400, "CREDENTIAL_HEADER_INVALID");
    }
  }
  return Object.fromEntries(entries);
}

export class IntegrationCredentialRepository {
  constructor(private readonly db: SupabaseClient) {}

  async upsert(input: {
    workspaceId: string;
    name: string;
    headers: Record<string, string>;
    actorUserId: string;
  }) {
    const headers = safeHeaders(input.headers);
    const serialized = JSON.stringify(headers);
    const fingerprint = createHash("sha256").update(serialized).digest("hex").slice(0, 16);
    const { data, error } = await this.db.from("integration_credentials").upsert({
      workspace_id: input.workspaceId,
      name: input.name,
      encrypted_headers: encryptSecret(serialized),
      encryption_version: 1,
      fingerprint,
      created_by: input.actorUserId,
      rotated_at: new Date().toISOString(),
    }, { onConflict: "workspace_id,name" }).select("id,name,fingerprint,encryption_version,created_at,rotated_at").single();
    if (error) throw new AppError("Falha ao guardar credencial", 500, "CREDENTIAL_SAVE_ERROR", error);
    return data;
  }

  async list(workspaceId: string) {
    const { data, error } = await this.db.from("integration_credentials")
      .select("id,name,fingerprint,encryption_version,created_at,rotated_at")
      .eq("workspace_id", workspaceId).order("name");
    if (error) throw new AppError("Falha ao listar credenciais", 500, "CREDENTIAL_LIST_ERROR", error);
    return data ?? [];
  }

  async secretHeaders(workspaceId: string, credentialId?: string) {
    if (!credentialId) return {};
    const { data, error } = await this.db.from("integration_credentials")
      .select("encrypted_headers").eq("workspace_id", workspaceId).eq("id", credentialId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar credencial", 500, "CREDENTIAL_QUERY_ERROR", error);
    if (!data) throw new AppError("Credencial não encontrada", 404, "CREDENTIAL_NOT_FOUND");
    const decrypted = decryptSecret(data.encrypted_headers);
    try { return safeHeaders(JSON.parse(decrypted ?? "{}") as Record<string, string>); }
    catch (error) {
      if (error instanceof AppError) throw error;
      throw new AppError("Credencial armazenada inválida", 500, "CREDENTIAL_DECRYPT_ERROR");
    }
  }
}
