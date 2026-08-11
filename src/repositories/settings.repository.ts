import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";

export interface StoredSettings {
  workspace_id: string;
  singleton_key: "default";
  workspace_name: string;
  public_base_url: string | null;
  meta_graph_base_url: "https://graph.instagram.com" | "https://graph.facebook.com";
  meta_api_version: string;
  meta_ig_account_id: string | null;
  meta_access_token_encrypted: string | null;
  meta_app_secret_encrypted: string | null;
  meta_verify_token_encrypted: string | null;
  giveaway_keyword: string;
  required_instagram_profiles: string[];
  welcome_message: string;
  ask_whatsapp_message: string;
  ask_city_message: string;
  ask_neighborhood_message: string;
  ask_gift_recipient_message: string;
  final_instructions: string;
  proof_reminder_message: string;
  proof_received_message: string;
  already_received_message: string;
  created_at: string;
  updated_at: string;
}

export type StoredSettingsWrite = Omit<StoredSettings, "created_at" | "updated_at"> & {
  created_at?: string;
};

export class SettingsRepository {
  constructor(private readonly db: SupabaseClient) {}

  async get(workspaceId: string) {
    const { data, error } = await this.db
      .from("app_settings")
      .select("*")
      .eq("workspace_id", workspaceId)
      .eq("singleton_key", "default")
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao carregar configurações", 500, "SETTINGS_QUERY_ERROR", error);
    }
    return data as StoredSettings | null;
  }

  async save(workspaceId: string, settings: StoredSettingsWrite, changedFields: string[]) {
    const { data, error } = await this.db
      .from("app_settings")
      .upsert({ ...settings, workspace_id: workspaceId }, { onConflict: "workspace_id,singleton_key" })
      .select("*")
      .single();
    if (error) {
      throw new AppError("Falha ao salvar configurações", 500, "SETTINGS_SAVE_ERROR", error);
    }

    if (changedFields.length > 0) {
      const { error: auditError } = await this.db.from("settings_audit_log").insert({
        workspace_id: workspaceId,
        changed_fields: changedFields,
        changed_by: "admin_panel",
      });
      if (auditError) {
        throw new AppError(
          "Configuração salva, mas a auditoria falhou",
          500,
          "SETTINGS_AUDIT_ERROR",
          auditError,
        );
      }
    }

    return data as StoredSettings;
  }

  async findWorkspaceIdByInstagramAccount(igAccountId: string) {
    const { data, error } = await this.db
      .from("app_settings")
      .select("workspace_id")
      .eq("meta_ig_account_id", igAccountId)
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao resolver conta Meta", 500, "META_ROUTE_QUERY_ERROR", error);
    }
    return typeof data?.workspace_id === "string" ? data.workspace_id : null;
  }

  async listWebhookSecrets() {
    const { data, error } = await this.db
      .from("app_settings")
      .select("workspace_id,meta_app_secret_encrypted,meta_verify_token_encrypted")
      .not("meta_ig_account_id", "is", null);
    if (error) {
      throw new AppError("Falha ao carregar configuração de webhook", 500, "SETTINGS_QUERY_ERROR", error);
    }
    return data ?? [];
  }
}
