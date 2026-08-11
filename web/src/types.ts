export type LeadStatus =
  | "collecting"
  | "awaiting_proof"
  | "awaiting_validation"
  | "validated"
  | "rejected"
  | "disqualified";

export type WorkspaceRole = "owner" | "admin" | "builder" | "operator" | "viewer";
export type PlatformRole = "super_admin" | "support" | "viewer";

export interface PlatformIdentity {
  userId: string;
  role: PlatformRole;
}

export interface PlatformWorkspace {
  id: string;
  slug: string;
  name: string;
  status: WorkspaceSummary["status"];
  created_at: string;
  health: { members: number; leads: number; deadLetters: number; degradedConnections: number; openAlerts: number; deliveryFailures: number; notificationFailures: number; retries: number; lagSeconds: number; meteredUnits: number; estimatedCostMicros: number };
}

export interface WorkspaceDiagnostics {
  workspace: WorkspaceSummary & { created_at: string };
  aggregate: {
    leads: number;
    webhookQueued: number;
    outboxQueued: number;
    mediaQueued: number;
  };
  grantExpiresAt: string;
}

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  status: "active" | "suspended" | "pending_deletion" | "deleted";
  timezone: string;
  locale: string;
}

export interface WorkspaceMembership {
  userId: string;
  role: WorkspaceRole;
  status: "invited" | "active" | "disabled";
  workspace: WorkspaceSummary;
}

export interface AuthSession {
  authenticated: boolean;
  user: { userId: string; email: string | null; displayName: string | null } | null;
  workspaces: WorkspaceMembership[];
  activeWorkspace: WorkspaceMembership | null;
  requiresEmailConfirmation?: boolean;
}

export interface WorkspaceMember {
  userId: string;
  displayName: string | null;
  role: WorkspaceRole;
  status: "invited" | "active" | "disabled";
  acceptedAt: string | null;
  createdAt: string;
}

export interface WorkspaceInvitation {
  id: string;
  email: string;
  role: Exclude<WorkspaceRole, "owner">;
  status: "pending" | "accepted" | "revoked" | "expired";
  expiresAt: string;
  createdAt: string;
}

export interface LeadAnswer {
  question_key: string;
  answer: string;
  answered_at: string;
}

export interface LeadMedia {
  id: string;
  media_type: string;
  storage_path: string | null;
  capture_status: "pending" | "processing" | "captured" | "failed" | "dead_letter";
  capture_error: string | null;
  received_at: string;
}

export interface Lead {
  id: string;
  status: LeadStatus;
  current_step: string;
  full_name: string | null;
  whatsapp: string | null;
  city: string | null;
  neighborhood: string | null;
  gift_recipient: string | null;
  source_media_id: string | null;
  proof_received_at: string | null;
  created_at: string;
  updated_at: string;
  instagram_users: {
    id: string;
    instagram_scoped_user_id: string;
    username: string | null;
  };
  lead_answers: LeadAnswer[];
  lead_media: LeadMedia[];
}

export interface LeadsResponse {
  data: Lead[];
  total: number;
  page: number;
  limit: number;
}

export interface DashboardStats {
  total: number;
  byStatus: Record<LeadStatus, number>;
}

export type OperationFailureKind = "webhook" | "outbox" | "media";

export interface OperationFailure {
  id: string;
  kind: OperationFailureKind;
  status: string;
  attempts: number;
  lastError: string | null;
  reference: string;
  createdAt: string;
  unknownDelivery: boolean;
}

export interface OperationQueueHealth {
  queued: number;
  deadLetters: number;
  unknownDelivery: number;
  oldestQueuedAt: string | null;
}

export interface OperationHealth {
  webhook: OperationQueueHealth;
  outbox: OperationQueueHealth;
  media: OperationQueueHealth;
}

export type ChannelConnectionStatus =
  | "pending"
  | "active"
  | "degraded"
  | "expired"
  | "revoked"
  | "disconnected"
  | "error";

export interface ChannelAccount {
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

export interface MetaChannelConnection {
  configuration: {
    ready: boolean;
    redirectUri?: string;
    apiVersion: string;
    permissions: string[];
  };
  connection: ChannelAccount | null;
}

export interface MetaAccountCandidate {
  id: string;
  externalAccountId: string;
  pageId: string;
  username: string | null;
  displayName: string;
  permissions: string[];
}

export interface GenericDomainSummary {
  contacts: number;
  identities: number;
  fieldDefinitions: number;
  migratedEnrollments: number;
  legacyFlow: null | {
    id: string;
    name: string;
    status: string;
    draftRevision: number;
    publishedVersion: null | {
      id: string;
      versionNumber: number;
      contentHash: string;
      publishedAt: string;
    };
  };
  legacyCampaign: null | {
    id: string;
    name: string;
    status: string;
    reentryPolicy: Record<string, unknown>;
  };
  reconciliation: null | {
    identities: { legacy: number; mapped: number };
    leads: { legacy: number; mapped: number };
    fieldValues: { expected: number; migrated: number };
    verifiedAt: string;
  };
}

export type BuilderNodeType =
  | "start" | "message" | "question" | "choice" | "condition" | "action"
  | "delay" | "webhook" | "subflow" | "human_handoff" | "end";

export interface FlowNode {
  id: string;
  type: BuilderNodeType;
  name: string;
  position: { x: number; y: number };
  config: Record<string, unknown>;
}

export interface FlowEdge {
  id: string;
  source: string;
  sourcePort: string;
  target: string;
  targetPort?: string;
}

export interface FlowGraph {
  schemaVersion: 1;
  entryNodeId: string;
  nodes: FlowNode[];
  edges: FlowEdge[];
  settings: { maxInternalTransitionsPerRun: number; onUnhandledMessage: "keep_waiting" | "fail" };
}

export interface FlowDraft {
  id: string;
  name: string;
  description: string | null;
  status: "draft" | "published" | "archived";
  published_version_id: string | null;
  draft_graph: FlowGraph;
  draft_revision: number;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
}

export interface FlowListItem {
  id: string;
  name: string;
  description: string | null;
  status: FlowDraft["status"];
  draft_revision: number;
  published_version_id: string | null;
  created_at: string;
  updated_at: string;
  archived_at?: string | null;
}

export interface FlowVersionSummary {
  id: string;
  flow_id: string;
  version_number: number;
  content_hash: string;
  published_by: string | null;
  published_at: string;
  source_version_id: string | null;
  change_summary: string | null;
}

export interface FlowTemplateSummary {
  key: string;
  version: number;
  name: string;
  description: string;
  triggerTypes: string[];
  collectedData: string[];
}

export interface FlowSimulationResult {
  completed: boolean;
  boundary: "completed" | "waiting_input" | "waiting_time" | "external_boundary" | "failed";
  trace: Array<{
    sequence: number; nodeId: string; nodeType: BuilderNodeType; event: string;
    port?: string; output?: Record<string, unknown>;
  }>;
  state: { variables: Record<string, unknown>; tags: string[]; virtualTime: string; remainingInputs: number };
  errors: Array<{ code: string; message: string; nodeId?: string }>;
}

export interface FlowTestRecipient {
  id: string;
  contact_id: string;
  contact_identity_id: string;
  channel_account_id: string;
  authorized_at: string;
  revoked_at: string | null;
  contacts?: { display_name: string | null } | null;
  contact_identities?: { username: string | null; external_contact_id: string } | null;
  channel_accounts?: { username: string | null; connection_status: string } | null;
}

export interface ContactListItem {
  id: string; display_name: string | null; email_normalized: string | null; phone_e164: string | null;
  status: "active" | "opted_out" | "blocked" | "anonymized"; created_source: string;
  first_seen_at: string; last_seen_at: string;
  identities: Array<{ id: string; provider: string; username: string | null; external_contact_id: string; last_interaction_at: string }>;
  tags: Array<{ id: string; name: string; color: string }>;
}
export type ContactDetail = Omit<ContactListItem, "tags"> & {
  fields: Array<{ value: unknown; updated_at: string; source_type: string; custom_field_definitions: { id: string; key: string; label: string; type: string; is_sensitive: boolean; is_archived: boolean } }>;
  tags: Array<{ applied_at: string; tags: { id: string; name: string; color: string; archived_at: string | null } }>;
  campaigns: Array<{ id: string; status: string; enrolled_at: string; completed_at: string | null; campaigns: { id: string; name: string; status: string } }>;
};
export interface ContactTimelineEvent {
  id: string; event_type: string; actor_type: string; actor_id: string | null; source_type: string;
  source_id: string | null; summary: Record<string, unknown>; occurred_at: string;
}
export interface SavedSegment {
  id: string; name: string; expression: Record<string, unknown>; archived_at: string | null;
  degraded: boolean; degradedReasons: string[]; count: number | null; countCapped?: boolean; calculatedAt: string;
}
export interface CrmJob {
  id: string; status: "pending" | "processing" | "completed" | "failed" | "cancelled";
  total_rows?: number; processed_rows: number; valid_rows?: number; invalid_rows?: number;
  created_rows?: number; updated_rows?: number; expires_at?: string | null; created_at: string; last_error: string | null;
}

export interface InboxConversation {
  id: string; status: "open" | "pending" | "closed" | "blocked";
  automation_status: "active" | "paused_by_human" | "paused_policy" | "none";
  automation_pause_reason: string | null; assigned_to: string | null; revision: number;
  last_message_at: string; last_inbound_at: string | null; messaging_window_expires_at: string | null;
  contact: { id: string; display_name: string | null; email: string | null; phone: string | null };
  channel: { id: string; provider: string; username: string | null; status: string };
  last_message: { direction: string; sender_type: string; content: { type?: string; text?: string }; status: string; at: string } | null;
  unread_count: number;
}
export interface InboxTranscriptItem {
  id: string; kind: "message" | "note" | "system"; direction?: "inbound" | "outbound";
  sender_type: "contact" | "automation" | "human" | "system"; content: Record<string, unknown>;
  status: string; created_at: string; provider_occurred_at?: string | null; flow_execution_id?: string | null;
  media?: { id: string; media_type: string; capture_status: string; storage_path: string | null } | null;
}
export interface QuickReply {
  id: string; name: string; shortcut: string; body: string; sort_order: number; archived_at: string | null;
}
export interface AutomationTrigger {
  id: string; campaign_id: string | null; flow_id: string; channel_account_id: string;
  type: "comment_keyword" | "dm_keyword" | "dm_catch_all" | "postback";
  config: Record<string, unknown>; priority: number; is_active: boolean; current_version_id: string | null;
  trigger_versions?: { id: string; version_number: number; flow_version_id: string; published_at: string } | null;
}
export interface AutomationCapabilityAccount {
  id: string; username: string | null; rolloutMode: "beta" | "ga";
  capabilities: { commentKeyword: boolean; directKeyword: boolean; postback: boolean };
  appReview: {
    commentAutomation: { approved: boolean; reviewStatus: string; liveTestStatus: string; evidenceReference: string | null };
    messagingAutomation: { approved: boolean; reviewStatus: string; liveTestStatus: string; evidenceReference: string | null };
  };
}
export interface AutomationCampaign {
  id: string; name: string; status: "draft" | "scheduled" | "active" | "paused" | "completed" | "archived";
  starts_at: string | null; ends_at: string | null; reentry_policy: Record<string, unknown>; current_version_id: string | null;
  campaign_versions?: { id: string; version_number: number; content_hash: string; published_at: string } | null;
}
export interface ExecutionDetail {
  execution: Record<string, unknown> & { id: string; status: string; current_node_id: string; wait_reason?: string | null; wake_at?: string | null; failure_code?: string | null };
  events: Array<{ id: string; sequence: number; event_type: string; node_id: string | null; output_summary: Record<string, unknown>; error_code: string | null; occurred_at: string }>;
  jobs: Array<Record<string, unknown>>; outbox: Array<Record<string, unknown>>; routingDecision: Record<string, unknown> | null;
}
export interface AnalyticsMetric {
  key: string; value: number | null; definition: null | { label: string; description: string; unit: string; version: number; dedupe_rule: string };
}
export interface AnalyticsDashboard {
  period: { from: string; to: string; campaignId?: string; flowId?: string; flowVersionId?: string };
  suppressed: boolean; suppressionThreshold: number; metrics: AnalyticsMetric[]; series: Array<Record<string, unknown>>;
  mixedVersions: Array<{ flowId: string; versions: string[] }>; timezone: string | null; updatedAt: string | null;
  reconciliation: null | { divergent: boolean; source_count: number; aggregate_count: number; completed_at: string };
}
export interface UsageSummary { meter_key: string; meter_version: number; label: string; unit: string; quantity: number; estimated_cost_micros: number; }
export interface OperationalAlert {
  id: string; rule_key: string; severity: "info" | "warning" | "high" | "critical"; status: "open" | "acknowledged" | "resolved";
  observed_value: number; threshold_value: number; occurrence_count: number; last_seen_at: string;
  technical_entity_kind: string | null; technical_entity_id: string | null;
  operational_alert_rules: { title: string; owner_role: string; runbook_path: string; window_seconds: number };
}
export interface BillingPrice {
  id: string; provider: string; environment: "sandbox" | "production"; external_price_id: string; currency: string; amount_minor: number; interval: "month" | "year";
  billing_plans: { id: string; plan_key: string; name: string; description: string; trial_days: number; grace_days: number; active: boolean };
}
export interface BillingStatus {
  configured: boolean; provider: string; environment: string; enforcementActive: boolean;
  subscription: null | Record<string, unknown> & { status: string; current_period_end?: string | null; cancel_at_period_end?: boolean };
  entitlements: Array<{ featureKey: string; allowed: boolean; degraded: boolean; code: string; allowance: number | null; usage: number; explanation: string; enforcementActive: boolean }>;
  notificationHealth: { total: number; pending: number; failed: number; bounced: number };
}
export interface OnboardingState {
  completed: boolean; dismissed: boolean;
  help: { version: number; href: string; policy: string };
  steps: Array<{ key: string; label: string; complete: boolean; href: string }>;
}
export interface GovernanceOverview {
  decisions: Array<{ decision_key:string; title:string; status:string; parameters:Record<string,unknown>; approved_at:string|null }>;
  policies: Array<{ id:string;category:string;version:number;retention_days:number;action:string;status:string;legal_basis:string;effective_at:string|null }>;
  holds: Array<{ id:string;category:string;reason:string;legal_basis:string;expires_at:string|null }>;
  jobs: Array<{ id:string;category:string;eligible_count:number;external_required:boolean;requested_by:string;status:string;cutoff_at:string;last_error:string|null;created_at:string }>;
  evidence: Array<{ id:string;category:string;selected_count:number;database_affected_count:number;storage_deleted_count:number;result:string;recorded_at:string }>;
  subjectRequests: Array<{ id:string;contact_id:string;request_type:string;scope:string[];legal_basis:string;due_at:string;requested_by:string;status:string;preview:Record<string,number>;output_expires_at:string|null;completed_at:string|null;created_at:string }>;
  workspaceDeletion:null|{id:string;status:string;execute_after:string;created_at:string;completed_at:string|null};
}
export interface GaReadiness { gate:"GATE-GA";ready:boolean;blockers:Array<{code:string;message:string;reference?:string}> }

export interface FlowValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
  path?: string;
}

export interface FlowValidation {
  valid: boolean;
  errors: FlowValidationIssue[];
  warnings: FlowValidationIssue[];
}

export interface BuilderCatalog {
  variables: Array<{
    scope: string; key: string; type: string; label: string;
    sensitive?: boolean; archived?: boolean;
  }>;
  fields: Array<{
    id: string; key: string; label: string; type: string;
    is_sensitive: boolean; is_archived: boolean;
  }>;
  tags: Array<{ id: string; name: string; color: string; archived_at: string | null }>;
  subflowVersions: Array<{ id: string; flowId: string; versionNumber: number }>;
}

export interface AdminSettings {
  workspaceName: string;
  publicBaseUrl?: string;
  metaGraphBaseUrl: "https://graph.instagram.com" | "https://graph.facebook.com";
  metaApiVersion: string;
  metaIgAccountId?: string;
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
  hasMetaAccessToken: boolean;
  hasMetaAppSecret: boolean;
  hasMetaVerifyToken: boolean;
  webhookUrl: string | null;
  isMetaReady: boolean;
  updatedAt: string | null;
}

export interface SettingsPayload extends Omit<
  AdminSettings,
  | "hasMetaAccessToken"
  | "hasMetaAppSecret"
  | "hasMetaVerifyToken"
  | "webhookUrl"
  | "isMetaReady"
  | "updatedAt"
> {
  metaAccessToken?: string;
  metaAppSecret?: string;
  metaVerifyToken?: string;
}

export const STATUS_LABELS: Record<LeadStatus, string> = {
  collecting: "Coletando dados",
  awaiting_proof: "Aguardando print",
  awaiting_validation: "Validar print",
  validated: "Validado",
  rejected: "Rejeitado",
  disqualified: "Desclassificado",
};
