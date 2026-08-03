export interface RuntimeSettings {
  workspaceName: string;
  publicBaseUrl?: string;
  metaGraphBaseUrl: "https://graph.instagram.com" | "https://graph.facebook.com";
  metaApiVersion: string;
  metaIgAccountId?: string;
  metaAccessToken?: string;
  metaAppSecret?: string;
  metaVerifyToken?: string;
  giveawayKeyword: string;
  requiredInstagramProfiles: string[];
  welcomeMessage: string;
  askWhatsappMessage: string;
  askCityMessage: string;
  askNeighborhoodMessage: string;
  askGiftRecipientMessage: string;
  finalInstructions: string;
  proofReminderMessage: string;
  proofReceivedMessage: string;
  alreadyReceivedMessage: string;
}

export interface AdminSettings extends Omit<
  RuntimeSettings,
  "metaAccessToken" | "metaAppSecret" | "metaVerifyToken"
> {
  hasMetaAccessToken: boolean;
  hasMetaAppSecret: boolean;
  hasMetaVerifyToken: boolean;
  webhookUrl: string | null;
  isMetaReady: boolean;
  updatedAt: string | null;
}

export interface SettingsUpdate extends Omit<
  RuntimeSettings,
  "metaAccessToken" | "metaAppSecret" | "metaVerifyToken"
> {
  metaAccessToken?: string;
  metaAppSecret?: string;
  metaVerifyToken?: string;
}

