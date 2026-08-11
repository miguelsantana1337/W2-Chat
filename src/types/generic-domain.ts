export type ContactStatus = "active" | "opted_out" | "blocked" | "anonymized";
export type CustomFieldType =
  | "text"
  | "number"
  | "boolean"
  | "date"
  | "datetime"
  | "phone"
  | "email"
  | "url";
export type CommunicationStatus = "unknown" | "granted" | "opted_out" | "blocked";

export interface ContactRecord {
  id: string;
  workspace_id: string;
  display_name: string | null;
  email_normalized: string | null;
  phone_e164: string | null;
  status: ContactStatus;
  first_seen_at: string;
  last_seen_at: string;
  created_source: string;
}

export interface CustomFieldDefinition {
  id: string;
  workspace_id: string;
  key: string;
  label: string;
  type: CustomFieldType;
  validation: Record<string, unknown>;
  is_sensitive: boolean;
  is_archived: boolean;
}

export interface FlowRecord {
  id: string;
  workspace_id: string;
  system_key: string | null;
  name: string;
  description: string | null;
  status: "draft" | "published" | "archived";
  published_version_id: string | null;
  draft_graph: Record<string, unknown>;
  draft_revision: number;
  created_at: string;
  updated_at: string;
}

export interface FlowVersionRecord {
  id: string;
  workspace_id: string;
  flow_id: string;
  version_number: number;
  schema_version: number;
  graph: Record<string, unknown>;
  content_hash: string;
  published_by: string | null;
  published_at: string;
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
