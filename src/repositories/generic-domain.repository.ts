import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import type {
  CommunicationStatus,
  ContactRecord,
  CustomFieldDefinition,
  CustomFieldType,
  FlowRecord,
  FlowVersionRecord,
  GenericDomainSummary,
} from "../types/generic-domain.js";

function firstRow<T>(data: T | T[] | null): T | null {
  return Array.isArray(data) ? (data[0] ?? null) : data;
}

export class GenericDomainRepository {
  constructor(private readonly db: SupabaseClient) {}

  async resolveIdentity(input: {
    workspaceId: string;
    externalAccountId: string;
    externalContactId: string;
    username?: string;
    profileSnapshot?: Record<string, unknown>;
    source?: string;
  }) {
    const { data, error } = await this.db.rpc("resolve_contact_identity", {
      p_workspace_id: input.workspaceId,
      p_external_account_id: input.externalAccountId,
      p_external_contact_id: input.externalContactId,
      p_username: input.username ?? null,
      p_profile_snapshot: input.profileSnapshot ?? {},
      p_created_source: input.source ?? "inbound",
    });
    if (error) {
      throw new AppError("Falha ao resolver contato", 500, "CONTACT_RESOLUTION_ERROR", error);
    }
    return firstRow(data) as ContactRecord;
  }

  async recordInboundWindow(workspaceId: string, contactId: string, source: string, occurredAt?: string) {
    const { error } = await this.db.rpc("record_contact_inbound_window", {
      p_workspace_id: workspaceId,
      p_contact_id: contactId,
      p_source: source,
      p_occurred_at: occurredAt ?? new Date().toISOString(),
    });
    if (error) throw new AppError("Falha ao registrar janela do canal", 500, "CHANNEL_WINDOW_UPDATE_ERROR", error);
  }

  async communicationDecision(workspaceId: string, contactId: string) {
    const { data, error } = await this.db.rpc("contact_communication_decision", {
      p_workspace_id: workspaceId,
      p_contact_id: contactId,
      p_provider: "instagram",
      p_purpose: "automation",
    });
    if (error) {
      throw new AppError("Falha ao avaliar comunicação", 500, "COMMUNICATION_POLICY_ERROR", error);
    }
    const decision = firstRow(data) as { allowed?: boolean; decision_code?: string } | null;
    if (!decision) throw new AppError("Contato não encontrado", 404, "CONTACT_NOT_FOUND");
    return { allowed: decision.allowed === true, code: decision.decision_code ?? "blocked" };
  }

  async setCommunicationStatus(input: {
    workspaceId: string;
    contactId: string;
    status: CommunicationStatus;
    source: string;
    reason?: string;
    actorUserId?: string;
    evidenceRef?: string;
  }) {
    const { data, error } = await this.db.rpc("set_contact_communication_status", {
      p_workspace_id: input.workspaceId,
      p_contact_id: input.contactId,
      p_status: input.status,
      p_source: input.source,
      p_reason: input.reason ?? null,
      p_actor_user_id: input.actorUserId ?? null,
      p_evidence_ref: input.evidenceRef ?? null,
      p_provider: "instagram",
      p_purpose: "automation",
    });
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (detail.includes("COMMUNICATION_REACTIVATION_REQUIRES_AUTHORITY")) {
        throw new AppError(
          "Reativação exige usuário autorizado, origem e justificativa.",
          403,
          "COMMUNICATION_REACTIVATION_REQUIRES_AUTHORITY",
        );
      }
      throw new AppError("Falha ao atualizar comunicação", 500, "COMMUNICATION_UPDATE_ERROR", error);
    }
    return firstRow(data);
  }

  async linkLegacyLead(workspaceId: string, leadId: string, contactId: string) {
    const { error } = await this.db.rpc("link_legacy_lead_to_generic_domain", {
      p_workspace_id: workspaceId,
      p_lead_id: leadId,
      p_contact_id: contactId,
    });
    if (error) {
      throw new AppError("Falha ao vincular participação", 500, "DOMAIN_LINK_ERROR", error);
    }
  }

  async listContacts(workspaceId: string, limit = 25) {
    const { data, error } = await this.db
      .from("contacts")
      .select("id,display_name,email_normalized,phone_e164,status,first_seen_at,last_seen_at,created_source,contact_identities(provider,external_contact_id,username,last_interaction_at)")
      .eq("workspace_id", workspaceId)
      .order("last_seen_at", { ascending: false })
      .limit(limit);
    if (error) throw new AppError("Falha ao listar contatos", 500, "CONTACT_LIST_ERROR", error);
    return data ?? [];
  }

  async listFlows(workspaceId: string) {
    const { data, error } = await this.db.from("flows")
      .select("id,name,description,status,draft_revision,published_version_id,archived_at,created_at,updated_at")
      .eq("workspace_id", workspaceId).or("system_key.is.null,system_key.neq.legacy_giveaway")
      .order("updated_at", { ascending: false });
    if (error) throw new AppError("Falha ao listar fluxos", 500, "FLOW_QUERY_ERROR", error);
    return data ?? [];
  }

  async listTags(workspaceId: string) {
    const { data, error } = await this.db.from("tags")
      .select("id,name,color,archived_at").eq("workspace_id", workspaceId).order("name");
    if (error) throw new AppError("Falha ao listar tags", 500, "TAG_QUERY_ERROR", error);
    return data ?? [];
  }

  async getTag(workspaceId: string, tagId: string) {
    const { data, error } = await this.db.from("tags").select("*")
      .eq("workspace_id", workspaceId).eq("id", tagId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar tag", 500, "TAG_QUERY_ERROR", error);
    if (!data) throw new AppError("Tag não encontrada", 404, "TAG_NOT_FOUND");
    return data;
  }

  async getFieldDefinition(workspaceId: string, definitionId: string) {
    const { data, error } = await this.db.from("custom_field_definitions")
      .select("*").eq("workspace_id", workspaceId).eq("id", definitionId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar campo", 500, "FIELD_QUERY_ERROR", error);
    if (!data) throw new AppError("Campo não encontrado", 404, "FIELD_NOT_FOUND");
    return data as CustomFieldDefinition;
  }

  async listFieldDefinitions(workspaceId: string) {
    const { data, error } = await this.db.from("custom_field_definitions")
      .select("id,key,label,type,is_sensitive,is_archived")
      .eq("workspace_id", workspaceId).order("key");
    if (error) throw new AppError("Falha ao listar campos", 500, "FIELD_QUERY_ERROR", error);
    return data ?? [];
  }

  async createFieldDefinition(input: {
    workspaceId: string;
    key: string;
    label: string;
    type: CustomFieldType;
    validation: Record<string, unknown>;
    isSensitive: boolean;
    actorUserId: string;
  }) {
    const { data, error } = await this.db.from("custom_field_definitions").insert({
      workspace_id: input.workspaceId,
      key: input.key,
      label: input.label,
      type: input.type,
      validation: input.validation,
      is_sensitive: input.isSensitive,
      created_by: input.actorUserId,
    }).select("*").single();
    if (error) {
      if (`${error.message}`.includes("custom_field_definitions_workspace_id_key_key")) {
        throw new AppError("A chave deste campo já existe.", 409, "FIELD_KEY_CONFLICT");
      }
      throw new AppError("Falha ao criar campo", 500, "FIELD_CREATE_ERROR", error);
    }
    return data as CustomFieldDefinition;
  }

  async updateFieldDefinition(input: {
    workspaceId: string;
    definitionId: string;
    label?: string;
    isArchived?: boolean;
  }) {
    const { data, error } = await this.db.from("custom_field_definitions").update({
      ...(input.label !== undefined ? { label: input.label } : {}),
      ...(input.isArchived !== undefined ? { is_archived: input.isArchived } : {}),
    }).eq("workspace_id", input.workspaceId).eq("id", input.definitionId)
      .select("*").maybeSingle();
    if (error) throw new AppError("Falha ao atualizar campo", 500, "FIELD_UPDATE_ERROR", error);
    if (!data) throw new AppError("Campo não encontrado", 404, "FIELD_NOT_FOUND");
    return data as CustomFieldDefinition;
  }

  async setContactField(input: {
    workspaceId: string;
    contactId: string;
    definitionId: string;
    value: unknown;
    sourceType: "manual" | "execution";
    actorUserId?: string;
    executionId?: string;
  }) {
    const { data, error } = await this.db.from("contact_field_values").upsert({
      workspace_id: input.workspaceId,
      contact_id: input.contactId,
      field_definition_id: input.definitionId,
      value: input.value,
      source_type: input.sourceType,
      source_actor_id: input.actorUserId ?? null,
      source_execution_id: input.executionId ?? null,
    }, { onConflict: "contact_id,field_definition_id" }).select("*").single();
    if (error) {
      if (`${error.message} ${error.details ?? ""}`.includes("CUSTOM_FIELD_VALUE_INVALID")) {
        throw new AppError("Valor incompatível com o tipo do campo.", 400, "FIELD_VALUE_INVALID");
      }
      throw new AppError("Falha ao salvar campo", 500, "FIELD_VALUE_ERROR", error);
    }
    return data;
  }

  async createTag(input: {
    workspaceId: string;
    name: string;
    color: string;
    actorUserId: string;
  }) {
    const { data, error } = await this.db.from("tags").insert({
      workspace_id: input.workspaceId,
      name: input.name,
      color: input.color,
      created_by: input.actorUserId,
    }).select("*").single();
    if (error) {
      if (`${error.message}`.includes("tags_workspace_name_ci_key")) {
        throw new AppError("Esta tag já existe.", 409, "TAG_NAME_CONFLICT");
      }
      throw new AppError("Falha ao criar tag", 500, "TAG_CREATE_ERROR", error);
    }
    return data;
  }

  async applyTag(input: {
    workspaceId: string;
    contactId: string;
    tagId: string;
    actorType: "user" | "execution";
    actorId: string;
  }) {
    const { data, error } = await this.db.from("contact_tags").upsert({
      workspace_id: input.workspaceId,
      contact_id: input.contactId,
      tag_id: input.tagId,
      applied_by_type: input.actorType,
      applied_by_id: input.actorId,
    }, { onConflict: "contact_id,tag_id", ignoreDuplicates: true }).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao aplicar tag", 500, "TAG_APPLY_ERROR", error);
    return data;
  }

  async removeTag(workspaceId: string, contactId: string, tagId: string) {
    const { error, count } = await this.db.from("contact_tags").delete({ count: "exact" })
      .eq("workspace_id", workspaceId).eq("contact_id", contactId).eq("tag_id", tagId);
    if (error) throw new AppError("Falha ao remover tag", 500, "TAG_REMOVE_ERROR", error);
    return { removed: (count ?? 0) > 0 };
  }

  async archiveTag(workspaceId: string, tagId: string) {
    const { data, error } = await this.db.from("tags")
      .update({ archived_at: new Date().toISOString() })
      .eq("workspace_id", workspaceId).eq("id", tagId)
      .select("*").maybeSingle();
    if (error) throw new AppError("Falha ao arquivar tag", 500, "TAG_ARCHIVE_ERROR", error);
    if (!data) throw new AppError("Tag não encontrada", 404, "TAG_NOT_FOUND");
    return data;
  }

  async createFlow(input: {
    workspaceId: string;
    name: string;
    description?: string;
    graph: Record<string, unknown>;
    actorUserId: string;
  }) {
    const { data, error } = await this.db.rpc("create_flow_draft", {
      p_workspace_id: input.workspaceId,
      p_name: input.name,
      p_description: input.description ?? "",
      p_graph: input.graph,
      p_actor_user_id: input.actorUserId,
    });
    if (error) throw new AppError("Falha ao criar fluxo", 500, "FLOW_CREATE_ERROR", error);
    return firstRow(data) as FlowRecord;
  }

  async getFlow(workspaceId: string, flowId: string) {
    const { data, error } = await this.db.from("flows").select("*")
      .eq("workspace_id", workspaceId).eq("id", flowId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar fluxo", 500, "FLOW_QUERY_ERROR", error);
    if (!data) throw new AppError("Fluxo não encontrado", 404, "FLOW_NOT_FOUND");
    return data as FlowRecord;
  }

  async listFlowVersions(workspaceId: string, flowId?: string) {
    let query = this.db.from("flow_versions")
      .select("id,flow_id,graph,version_number,content_hash,published_by,published_at,source_version_id,change_summary")
      .eq("workspace_id", workspaceId);
    if (flowId) query = query.eq("flow_id", flowId);
    const { data, error } = await query.order("published_at", { ascending: false });
    if (error) throw new AppError("Falha ao listar versões", 500, "FLOW_VERSION_QUERY_ERROR", error);
    return data ?? [];
  }

  async listIntegrationCredentialIds(workspaceId: string) {
    const { data, error } = await this.db.from("integration_credentials").select("id").eq("workspace_id", workspaceId);
    if (error) throw new AppError("Falha ao listar credenciais", 500, "CREDENTIAL_QUERY_ERROR", error);
    return (data ?? []).map((item) => item.id as string);
  }

  async updateFlow(input: {
    workspaceId: string;
    flowId: string;
    expectedRevision: number;
    graph: Record<string, unknown>;
    actorUserId: string;
  }) {
    const { data, error } = await this.db.rpc("update_flow_draft", {
      p_workspace_id: input.workspaceId,
      p_flow_id: input.flowId,
      p_expected_revision: input.expectedRevision,
      p_graph: input.graph,
      p_actor_user_id: input.actorUserId,
    });
    if (error) {
      if (error.code === "40001" || `${error.message}`.includes("FLOW_REVISION_CONFLICT")) {
        const current = await this.getFlow(input.workspaceId, input.flowId);
        throw new AppError(
          "O fluxo mudou em outra sessão.",
          409,
          "FLOW_REVISION_CONFLICT",
          { current },
          true,
        );
      }
      throw new AppError("Falha ao salvar fluxo", 500, "FLOW_UPDATE_ERROR", error);
    }
    return firstRow(data) as FlowRecord;
  }

  async publishFlow(input: {
    workspaceId: string;
    flowId: string;
    expectedRevision: number;
    actorUserId: string;
  }) {
    const { data, error } = await this.db.rpc("publish_flow_draft", {
      p_workspace_id: input.workspaceId,
      p_flow_id: input.flowId,
      p_expected_revision: input.expectedRevision,
      p_actor_user_id: input.actorUserId,
    });
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (error.code === "40001" || detail.includes("FLOW_REVISION_CONFLICT")) {
        const current = await this.getFlow(input.workspaceId, input.flowId);
        throw new AppError("Revisão de publicação obsoleta.", 409, "FLOW_REVISION_CONFLICT", {
          current,
        }, true);
      }
      if (detail.includes("FLOW_IDENTICAL_VERSION_EXISTS")) {
        throw new AppError("Este conteúdo já possui uma versão publicada.", 409, "FLOW_IDENTICAL_VERSION_EXISTS");
      }
      if (detail.includes("FLOW_IDENTICAL_TO_CURRENT_VERSION")) {
        throw new AppError("O draft é idêntico à versão atualmente publicada.", 409, "FLOW_IDENTICAL_TO_CURRENT_VERSION");
      }
      throw new AppError("Falha ao publicar fluxo", 500, "FLOW_PUBLISH_ERROR", error);
    }
    return firstRow(data) as FlowVersionRecord;
  }

  async rollbackFlow(input: {
    workspaceId: string;
    flowId: string;
    sourceVersionId: string;
    expectedRevision: number;
    actorUserId: string;
  }) {
    const { data, error } = await this.db.rpc("rollback_flow_version", {
      p_workspace_id: input.workspaceId,
      p_flow_id: input.flowId,
      p_source_version_id: input.sourceVersionId,
      p_expected_revision: input.expectedRevision,
      p_actor_user_id: input.actorUserId,
      p_publish: true,
    });
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (error.code === "40001" || detail.includes("FLOW_REVISION_CONFLICT")) {
        const current = await this.getFlow(input.workspaceId, input.flowId);
        throw new AppError("Revisão de rollback obsoleta.", 409, "FLOW_REVISION_CONFLICT", { current }, true);
      }
      if (detail.includes("FLOW_VERSION_NOT_FOUND")) throw new AppError("Versão não encontrada.", 404, "FLOW_VERSION_NOT_FOUND");
      throw new AppError("Falha ao reverter fluxo", 500, "FLOW_ROLLBACK_ERROR", error);
    }
    return firstRow(data) as FlowRecord;
  }

  async archiveFlow(input: {
    workspaceId: string;
    flowId: string;
    expectedRevision: number;
    activeExecutionPolicy: "continue" | "cancel";
    actorUserId: string;
  }) {
    const { data, error } = await this.db.rpc("archive_flow", {
      p_workspace_id: input.workspaceId,
      p_flow_id: input.flowId,
      p_expected_revision: input.expectedRevision,
      p_active_execution_policy: input.activeExecutionPolicy,
      p_actor_user_id: input.actorUserId,
    });
    if (error) {
      if (error.code === "40001" || `${error.message}`.includes("FLOW_REVISION_CONFLICT")) {
        const current = await this.getFlow(input.workspaceId, input.flowId);
        throw new AppError("Revisão de arquivamento obsoleta.", 409, "FLOW_REVISION_CONFLICT", { current }, true);
      }
      throw new AppError("Falha ao arquivar fluxo", 500, "FLOW_ARCHIVE_ERROR", error);
    }
    return firstRow(data) as FlowRecord;
  }

  async createCampaign(input: {
    workspaceId: string;
    name: string;
    startsAt?: string;
    endsAt?: string;
    reentryPolicy: { mode: "once" | "every_event" | "after_duration"; durationSeconds?: number };
    actorUserId: string;
  }) {
    const { data, error } = await this.db.from("campaigns").insert({
      workspace_id: input.workspaceId,
      name: input.name,
      status: "draft",
      starts_at: input.startsAt ?? null,
      ends_at: input.endsAt ?? null,
      reentry_policy: input.reentryPolicy,
      created_by: input.actorUserId,
    }).select("*").single();
    if (error) throw new AppError("Falha ao criar campanha", 500, "CAMPAIGN_CREATE_ERROR", error);
    return data;
  }

  async updateCampaignStatus(workspaceId: string, campaignId: string, status: string) {
    const { data, error } = await this.db.from("campaigns").update({ status })
      .eq("workspace_id", workspaceId).eq("id", campaignId).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao atualizar campanha", 500, "CAMPAIGN_UPDATE_ERROR", error);
    if (!data) throw new AppError("Campanha não encontrada", 404, "CAMPAIGN_NOT_FOUND");
    return data;
  }

  async createTrigger(input: {
    workspaceId: string;
    campaignId?: string;
    flowId: string;
    channelAccountId?: string;
    type: string;
    config: Record<string, unknown>;
    priority: number;
    isActive: boolean;
    publishedFlowVersionId?: string;
  }) {
    const { data, error } = await this.db.from("triggers").insert({
      workspace_id: input.workspaceId,
      campaign_id: input.campaignId ?? null,
      flow_id: input.flowId,
      channel_account_id: input.channelAccountId ?? null,
      type: input.type,
      config: input.config,
      priority: input.priority,
      is_active: input.isActive,
      published_flow_version_id: input.publishedFlowVersionId ?? null,
    }).select("*").single();
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (detail.includes("ACTIVE_TRIGGER_REQUIRES_VERSION") || detail.includes("TRIGGER_VERSION_FLOW_MISMATCH")) {
        throw new AppError("Trigger ativo exige versão publicada do mesmo fluxo.", 400, "TRIGGER_VERSION_INVALID");
      }
      throw new AppError("Falha ao criar trigger", 500, "TRIGGER_CREATE_ERROR", error);
    }
    return data;
  }

  async enrollContact(workspaceId: string, campaignId: string, contactId: string, sourceEventId?: string) {
    const { data, error } = await this.db.rpc("enroll_contact_in_campaign", {
      p_workspace_id: workspaceId,
      p_campaign_id: campaignId,
      p_contact_id: contactId,
      p_source_event_id: sourceEventId ?? null,
    });
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (detail.includes("CAMPAIGN_NOT_ACCEPTING_ENTRIES")) {
        throw new AppError("Campanha pausada ou inativa.", 409, "CAMPAIGN_NOT_ACCEPTING_ENTRIES");
      }
      throw new AppError("Falha ao inscrever contato", 500, "ENROLLMENT_ERROR", error);
    }
    return firstRow(data);
  }

  async summary(workspaceId: string): Promise<GenericDomainSummary> {
    const [contacts, identities, fields, enrollments, flowResult, campaignResult, reconciliation] =
      await Promise.all([
        this.db.from("contacts").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId),
        this.db.from("contact_identities").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId),
        this.db.from("custom_field_definitions").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId),
        this.db.from("campaign_enrollments").select("id", { count: "exact", head: true }).eq("workspace_id", workspaceId),
        this.db.from("flows").select("id,name,status,draft_revision,published_version_id")
          .eq("workspace_id", workspaceId).eq("system_key", "legacy_giveaway").maybeSingle(),
        this.db.from("campaigns").select("id,name,status,reentry_policy")
          .eq("workspace_id", workspaceId).eq("system_key", "legacy_giveaway").maybeSingle(),
        this.db.from("domain_migration_reconciliation").select("*")
          .eq("workspace_id", workspaceId).eq("migration_key", "legacy_giveaway_v1")
          .order("verified_at", { ascending: false }).limit(1).maybeSingle(),
      ]);
    const failure = [contacts, identities, fields, enrollments, flowResult, campaignResult, reconciliation]
      .find((result) => result.error);
    if (failure?.error) {
      throw new AppError("Falha ao carregar domínio V1", 500, "DOMAIN_SUMMARY_ERROR", failure.error);
    }

    let version: Record<string, unknown> | null = null;
    if (flowResult.data?.published_version_id) {
      const result = await this.db.from("flow_versions")
        .select("id,version_number,content_hash,published_at")
        .eq("workspace_id", workspaceId)
        .eq("id", flowResult.data.published_version_id).maybeSingle();
      if (result.error) throw new AppError("Falha ao carregar versão", 500, "DOMAIN_SUMMARY_ERROR", result.error);
      version = result.data;
    }
    const flow = flowResult.data;
    const campaign = campaignResult.data;
    const check = reconciliation.data;
    return {
      contacts: contacts.count ?? 0,
      identities: identities.count ?? 0,
      fieldDefinitions: fields.count ?? 0,
      migratedEnrollments: enrollments.count ?? 0,
      legacyFlow: flow ? {
        id: flow.id,
        name: flow.name,
        status: flow.status,
        draftRevision: flow.draft_revision,
        publishedVersion: version ? {
          id: String(version.id),
          versionNumber: Number(version.version_number),
          contentHash: String(version.content_hash),
          publishedAt: String(version.published_at),
        } : null,
      } : null,
      legacyCampaign: campaign ? {
        id: campaign.id,
        name: campaign.name,
        status: campaign.status,
        reentryPolicy: campaign.reentry_policy as Record<string, unknown>,
      } : null,
      reconciliation: check ? {
        identities: { legacy: Number(check.legacy_identity_count), mapped: Number(check.mapped_identity_count) },
        leads: { legacy: Number(check.legacy_lead_count), mapped: Number(check.mapped_enrollment_count) },
        fieldValues: { expected: Number(check.expected_field_value_count), migrated: Number(check.migrated_field_value_count) },
        verifiedAt: check.verified_at,
      } : null,
    };
  }
}
