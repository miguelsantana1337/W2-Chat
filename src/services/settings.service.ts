import { env } from "../config/env.js";
import {
  SettingsRepository,
  type StoredSettings,
  type StoredSettingsWrite,
} from "../repositories/settings.repository.js";
import type { AdminSettings, RuntimeSettings, SettingsUpdate } from "../types/settings.js";
import { decryptSecret, encryptSecret } from "../utils/encryption.js";

const DEFAULTS = {
  workspaceName: "W2 Chat",
  welcomeMessage:
    "Olá! Vi seu comentário com {{keyword}}. 🎁 Para participar, responda esta mensagem com seu nome completo.",
  askWhatsappMessage: "Ótimo! Qual é o seu WhatsApp com DDD?",
  askCityMessage: "Em qual cidade você mora?",
  askNeighborhoodMessage: "E qual é o seu bairro?",
  askGiftRecipientMessage: "Para finalizar: quem você quer presentear?",
  proofReminderMessage: "Para concluir, envie uma imagem (print) mostrando que você seguiu os perfis.",
  proofReceivedMessage: "Print recebido! ✅ Seu cadastro está aguardando validação da nossa equipe.",
  alreadyReceivedMessage: "Seu print já foi recebido e continua aguardando validação. ✅",
};

export class SettingsService {
  private readonly cached = new Map<
    string,
    { value: RuntimeSettings; updatedAt: string | null; expiresAt: number }
  >();

  constructor(private readonly repository: SettingsRepository) {}

  async getRuntimeSettings(workspaceId: string) {
    const cached = this.cached.get(workspaceId);
    if (cached && cached.expiresAt > Date.now()) return cached.value;

    const stored = await this.repository.get(workspaceId);
    const value = this.toRuntime(stored);
    this.cached.set(workspaceId, {
      value,
      updatedAt: stored?.updated_at ?? null,
      expiresAt: Date.now() + 10_000,
    });
    return value;
  }

  async getAdminSettings(workspaceId: string): Promise<AdminSettings> {
    const runtime = await this.getRuntimeSettings(workspaceId);
    return {
      workspaceName: runtime.workspaceName,
      publicBaseUrl: runtime.publicBaseUrl,
      metaGraphBaseUrl: runtime.metaGraphBaseUrl,
      metaApiVersion: runtime.metaApiVersion,
      metaIgAccountId: runtime.metaIgAccountId,
      giveawayKeyword: runtime.giveawayKeyword,
      requiredInstagramProfiles: runtime.requiredInstagramProfiles,
      welcomeMessage: runtime.welcomeMessage,
      askWhatsappMessage: runtime.askWhatsappMessage,
      askCityMessage: runtime.askCityMessage,
      askNeighborhoodMessage: runtime.askNeighborhoodMessage,
      askGiftRecipientMessage: runtime.askGiftRecipientMessage,
      finalInstructions: runtime.finalInstructions,
      proofReminderMessage: runtime.proofReminderMessage,
      proofReceivedMessage: runtime.proofReceivedMessage,
      alreadyReceivedMessage: runtime.alreadyReceivedMessage,
      hasMetaAccessToken: Boolean(runtime.metaAccessToken),
      hasMetaAppSecret: Boolean(runtime.metaAppSecret),
      hasMetaVerifyToken: Boolean(runtime.metaVerifyToken),
      webhookUrl: runtime.publicBaseUrl
        ? `${runtime.publicBaseUrl.replace(/\/$/, "")}/webhooks/meta`
        : null,
      isMetaReady: Boolean(
        runtime.metaAccessToken &&
          runtime.metaAppSecret &&
          runtime.metaVerifyToken &&
          runtime.metaIgAccountId,
      ),
      updatedAt: this.cached.get(workspaceId)?.updatedAt ?? null,
    };
  }

  async update(workspaceId: string, input: SettingsUpdate) {
    const existing = await this.repository.get(workspaceId);
    const current = this.toRuntime(existing);
    const changedFields = this.changedFields(current, input);

    const stored = await this.repository.save(
      workspaceId,
      {
        workspace_id: workspaceId,
        singleton_key: "default",
        workspace_name: input.workspaceName,
        public_base_url: input.publicBaseUrl || null,
        meta_graph_base_url: input.metaGraphBaseUrl,
        meta_api_version: input.metaApiVersion,
        meta_ig_account_id: input.metaIgAccountId || null,
        meta_access_token_encrypted: this.encryptedValue(
          input.metaAccessToken,
          existing?.meta_access_token_encrypted,
          current.metaAccessToken,
        ),
        meta_app_secret_encrypted: this.encryptedValue(
          input.metaAppSecret,
          existing?.meta_app_secret_encrypted,
          current.metaAppSecret,
        ),
        meta_verify_token_encrypted: this.encryptedValue(
          input.metaVerifyToken,
          existing?.meta_verify_token_encrypted,
          current.metaVerifyToken,
        ),
        giveaway_keyword: input.giveawayKeyword,
        required_instagram_profiles: input.requiredInstagramProfiles,
        welcome_message: input.welcomeMessage,
        ask_whatsapp_message: input.askWhatsappMessage,
        ask_city_message: input.askCityMessage,
        ask_neighborhood_message: input.askNeighborhoodMessage,
        ask_gift_recipient_message: input.askGiftRecipientMessage,
        final_instructions: input.finalInstructions,
        proof_reminder_message: input.proofReminderMessage,
        proof_received_message: input.proofReceivedMessage,
        already_received_message: input.alreadyReceivedMessage,
        created_at: existing ? undefined : new Date().toISOString(),
      } as StoredSettingsWrite,
      changedFields,
    );

    this.cached.delete(workspaceId);
    return this.getAdminSettings(workspaceId);
  }

  async findWorkspaceIdByInstagramAccount(igAccountId: string) {
    return this.repository.findWorkspaceIdByInstagramAccount(igAccountId);
  }

  async getWebhookVerification() {
    const rows = await this.repository.listWebhookSecrets();
    const storedAppSecrets = rows.flatMap((row) => {
      const value = decryptSecret(row.meta_app_secret_encrypted);
      return value ? [value] : [];
    });
    const storedVerifyTokens = rows.flatMap((row) => {
      const value = decryptSecret(row.meta_verify_token_encrypted);
      return value ? [value] : [];
    });
    return {
      appSecrets: env.META_APP_SECRET ? [env.META_APP_SECRET] : storedAppSecrets,
      verifyTokens: env.META_VERIFY_TOKEN ? [env.META_VERIFY_TOKEN] : storedVerifyTokens,
    };
  }

  private encryptedValue(next: string | undefined, stored: string | null | undefined, fallback?: string) {
    if (next) return encryptSecret(next);
    if (stored) return stored;
    return fallback ? encryptSecret(fallback) : null;
  }

  private toRuntime(stored: StoredSettings | null): RuntimeSettings {
    return {
      workspaceName: stored?.workspace_name ?? DEFAULTS.workspaceName,
      publicBaseUrl: stored?.public_base_url ?? env.PUBLIC_BASE_URL,
      metaGraphBaseUrl: stored?.meta_graph_base_url ?? env.META_GRAPH_BASE_URL,
      metaApiVersion: stored?.meta_api_version ?? env.META_API_VERSION,
      metaIgAccountId: stored?.meta_ig_account_id ?? env.META_IG_ACCOUNT_ID,
      metaAccessToken: decryptSecret(stored?.meta_access_token_encrypted) ?? env.META_ACCESS_TOKEN,
      metaAppSecret: decryptSecret(stored?.meta_app_secret_encrypted) ?? env.META_APP_SECRET,
      metaVerifyToken: decryptSecret(stored?.meta_verify_token_encrypted) ?? env.META_VERIFY_TOKEN,
      giveawayKeyword: stored?.giveaway_keyword ?? env.GIVEAWAY_KEYWORD,
      requiredInstagramProfiles:
        stored?.required_instagram_profiles ?? env.requiredInstagramProfiles,
      welcomeMessage: stored?.welcome_message ?? DEFAULTS.welcomeMessage,
      askWhatsappMessage: stored?.ask_whatsapp_message ?? DEFAULTS.askWhatsappMessage,
      askCityMessage: stored?.ask_city_message ?? DEFAULTS.askCityMessage,
      askNeighborhoodMessage: stored?.ask_neighborhood_message ?? DEFAULTS.askNeighborhoodMessage,
      askGiftRecipientMessage:
        stored?.ask_gift_recipient_message ?? DEFAULTS.askGiftRecipientMessage,
      finalInstructions: stored?.final_instructions ?? env.FINAL_INSTRUCTIONS,
      proofReminderMessage: stored?.proof_reminder_message ?? DEFAULTS.proofReminderMessage,
      proofReceivedMessage: stored?.proof_received_message ?? DEFAULTS.proofReceivedMessage,
      alreadyReceivedMessage: stored?.already_received_message ?? DEFAULTS.alreadyReceivedMessage,
    };
  }

  private changedFields(current: RuntimeSettings, next: SettingsUpdate) {
    const fields = Object.keys(next) as Array<keyof SettingsUpdate>;
    return fields.filter((field) => {
      if (["metaAccessToken", "metaAppSecret", "metaVerifyToken"].includes(field)) {
        return Boolean(next[field]);
      }
      return JSON.stringify(current[field as keyof RuntimeSettings]) !== JSON.stringify(next[field]);
    });
  }
}
