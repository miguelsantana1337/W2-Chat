export const LEAD_STATUSES = [
  "collecting",
  "awaiting_proof",
  "awaiting_validation",
  "validated",
  "rejected",
  "disqualified",
] as const;

export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const CONVERSATION_STEPS = [
  "name",
  "whatsapp",
  "city",
  "neighborhood",
  "gift_recipient",
  "proof",
  "complete",
] as const;

export type ConversationStep = (typeof CONVERSATION_STEPS)[number];

export const QUESTION_KEYS = [
  "name",
  "whatsapp",
  "city",
  "neighborhood",
  "gift_recipient",
] as const;

export type QuestionKey = (typeof QUESTION_KEYS)[number];

export interface InstagramUser {
  id: string;
  ig_account_id: string;
  instagram_scoped_user_id: string;
  username: string | null;
}

export interface Lead {
  id: string;
  instagram_user_id: string;
  source_comment_id: string | null;
  source_media_id: string | null;
  keyword: string;
  status: LeadStatus;
  current_step: ConversationStep;
  full_name: string | null;
  whatsapp: string | null;
  city: string | null;
  neighborhood: string | null;
  gift_recipient: string | null;
  proof_received_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface WebhookEventRecord {
  id: string;
  provider_event_id: string;
  event_type: string;
  ig_account_id: string | null;
  conversation_key: string;
  occurred_at: string;
  received_at: string;
  payload_version: number;
  payload: Record<string, unknown>;
  attempts: number;
}
