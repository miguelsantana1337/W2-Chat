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
  workspace_id: string;
  ig_account_id: string;
  instagram_scoped_user_id: string;
  username: string | null;
}

export interface Lead {
  id: string;
  workspace_id: string;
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
  workspace_id: string;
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

export type OutboundCommandType = "private_reply" | "text";

export interface OutboundCommandRecord {
  id: string;
  workspace_id: string;
  contact_id: string | null;
  flow_execution_id?: string | null;
  flow_node_id?: string | null;
  logical_message_key: string;
  command_type: OutboundCommandType;
  ig_account_id: string;
  recipient_id: string | null;
  comment_id: string | null;
  body: string;
  attempts: number;
}

export interface MediaCaptureJobRecord {
  id: string;
  workspace_id: string;
  lead_media_id: string;
  lead_id: string;
  source_url: string;
  attachment_index: number;
  attempts: number;
}
