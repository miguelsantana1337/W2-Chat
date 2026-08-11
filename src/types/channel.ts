export type ChannelConnectionStatus =
  | "pending"
  | "active"
  | "degraded"
  | "expired"
  | "revoked"
  | "disconnected"
  | "error";

export interface ChannelAccountSummary {
  id: string;
  workspaceId: string;
  provider: "instagram";
  externalAccountId: string;
  username: string | null;
  displayName: string | null;
  status: ChannelConnectionStatus;
  permissions: string[];
  tokenExpiresAt: string | null;
  lastHealthCheckAt: string | null;
  healthErrorCode: string | null;
  subscriptionState: Record<string, unknown>;
  tokenFingerprint: string | null;
}

export interface MetaAccountCandidate {
  id: string;
  externalAccountId: string;
  pageId: string;
  username: string | null;
  displayName: string;
  permissions: string[];
}

export interface StoredMetaAccountCandidate extends MetaAccountCandidate {
  accessToken: string;
  tokenExpiresAt: string | null;
}

export interface OAuthStatePayload {
  version: 1;
  nonce: string;
  userId: string;
  workspaceId: string;
  expiresAt: number;
}
