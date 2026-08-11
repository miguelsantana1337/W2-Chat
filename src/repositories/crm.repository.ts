import type { SupabaseClient } from "@supabase/supabase-js";

import type { ContactDedupeRule, ContactImportMapping, ParsedContactRow } from "../crm/csv.js";
import { AppError } from "../lib/app-error.js";

export interface ContactSearchFilters {
  search?: string; status?: string; tagId?: string; campaignId?: string;
  fieldKey?: string; fieldValue?: unknown; from?: string; to?: string;
  cursorAt?: string; cursorId?: string; limit?: number;
}

export class CrmRepository {
  constructor(private readonly db: SupabaseClient) {}

  async searchContacts(workspaceId: string, filters: ContactSearchFilters) {
    const { data, error } = await this.db.rpc("search_contacts", {
      p_workspace_id: workspaceId, p_search: filters.search ?? null, p_status: filters.status ?? null,
      p_tag_id: filters.tagId ?? null, p_campaign_id: filters.campaignId ?? null,
      p_field_key: filters.fieldKey ?? null, p_field_value: filters.fieldValue ?? null,
      p_from: filters.from ?? null, p_to: filters.to ?? null,
      p_cursor_at: filters.cursorAt ?? null, p_cursor_id: filters.cursorId ?? null,
      p_limit: filters.limit ?? 25,
    });
    if (error) throw new AppError("Falha ao buscar contatos", 500, "CRM_CONTACT_SEARCH_ERROR", error);
    const items = (data ?? []).map((item: { contact: unknown }) => item.contact as Record<string, unknown>);
    const last = data?.at(-1);
    return { items, nextCursor: last ? { at: last.cursor_at as string, id: last.cursor_id as string } : null };
  }

  async getContact(workspaceId: string, contactId: string) {
    const [contact, identities, fields, tags, campaigns] = await Promise.all([
      this.db.from("contacts").select("*").eq("workspace_id", workspaceId).eq("id", contactId).maybeSingle(),
      this.db.from("contact_identities").select("id,provider,external_contact_id,username,last_interaction_at,channel_account_id").eq("workspace_id", workspaceId).eq("contact_id", contactId),
      this.db.from("contact_field_values").select("value,updated_at,source_type,custom_field_definitions(id,key,label,type,is_sensitive,is_archived)").eq("workspace_id", workspaceId).eq("contact_id", contactId),
      this.db.from("contact_tags").select("applied_at,tags(id,name,color,archived_at)").eq("workspace_id", workspaceId).eq("contact_id", contactId),
      this.db.from("campaign_enrollments").select("id,status,enrolled_at,completed_at,campaigns(id,name,status)").eq("workspace_id", workspaceId).eq("contact_id", contactId),
    ]);
    const failed = [contact, identities, fields, tags, campaigns].find((result) => result.error);
    if (failed?.error) throw new AppError("Falha ao carregar contato", 500, "CRM_CONTACT_QUERY_ERROR", failed.error);
    if (!contact.data) throw new AppError("Contato não encontrado", 404, "CONTACT_NOT_FOUND");
    return { ...contact.data, identities: identities.data ?? [], fields: fields.data ?? [], tags: tags.data ?? [], campaigns: campaigns.data ?? [] };
  }

  async timeline(workspaceId: string, contactId: string, cursorAt?: string, cursorId?: string, limit = 30) {
    let eventQuery = this.db.from("contact_timeline_events").select("*")
      .eq("workspace_id", workspaceId).eq("contact_id", contactId);
    let executionQuery = this.db.from("flow_executions").select("id,status,current_node_id,flow_version_id,campaign_id,trigger_id,started_at,completed_at,failure_code,completion_reason")
      .eq("workspace_id", workspaceId).eq("contact_id", contactId);
    let outboundQuery = this.db.from("outbound_commands").select("id,status,command_type,flow_execution_id,flow_node_id,created_at,accepted_at,last_error")
      .eq("workspace_id", workspaceId).eq("contact_id", contactId);
    let enrollmentQuery = this.db.from("campaign_enrollments").select("id,status,campaign_id,enrolled_at,completed_at")
      .eq("workspace_id", workspaceId).eq("contact_id", contactId);
    if (cursorAt) {
      eventQuery = eventQuery.lte("occurred_at", cursorAt);
      executionQuery = executionQuery.lte("started_at", cursorAt);
      outboundQuery = outboundQuery.lte("created_at", cursorAt);
      enrollmentQuery = enrollmentQuery.lte("enrolled_at", cursorAt);
    }
    const [events, executions, outbound, enrollments] = await Promise.all([
      eventQuery.order("occurred_at", { ascending: false }).limit(limit),
      executionQuery.order("started_at", { ascending: false }).limit(limit),
      outboundQuery.order("created_at", { ascending: false }).limit(limit),
      enrollmentQuery.order("enrolled_at", { ascending: false }).limit(limit),
    ]);
    const failed = [events, executions, outbound, enrollments].find((result) => result.error);
    if (failed?.error) throw new AppError("Falha ao carregar timeline", 500, "CRM_TIMELINE_ERROR", failed.error);
    const items = [
      ...(events.data ?? []),
      ...(executions.data ?? []).map((item) => ({ id: `execution:${item.id}`, event_type: "flow_execution", actor_type: "execution", actor_id: item.id,
        source_type: "flow_execution", source_id: item.id, summary: { status: item.status, nodeId: item.current_node_id,
          flowVersionId: item.flow_version_id, campaignId: item.campaign_id, failureCode: item.failure_code, completionReason: item.completion_reason }, occurred_at: item.started_at })),
      ...(outbound.data ?? []).map((item) => ({ id: `outbound:${item.id}`, event_type: "message_outbound", actor_type: item.flow_execution_id ? "execution" : "user", actor_id: null,
        source_type: "outbox", source_id: item.id, summary: { status: item.status, type: item.command_type,
          executionId: item.flow_execution_id, nodeId: item.flow_node_id, failure: item.last_error ? "delivery_failed" : null }, occurred_at: item.created_at })),
      ...(enrollments.data ?? []).map((item) => ({ id: `enrollment:${item.id}`, event_type: "campaign_enrollment", actor_type: "system", actor_id: null,
        source_type: "campaign", source_id: item.campaign_id, summary: { status: item.status, campaignId: item.campaign_id }, occurred_at: item.enrolled_at })),
    ].filter((item) => !cursorAt || item.occurred_at < cursorAt || (item.occurred_at === cursorAt && item.id < (cursorId ?? "")))
      .sort((left, right) => right.occurred_at.localeCompare(left.occurred_at) || right.id.localeCompare(left.id)).slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: items.length === limit && last ? { at: last.occurred_at, id: last.id } : null };
  }

  async recordTimeline(input: { workspaceId: string; contactId: string; eventType: string; actorUserId: string; summary: Record<string, unknown> }) {
    const { error } = await this.db.from("contact_timeline_events").insert({
      workspace_id: input.workspaceId, contact_id: input.contactId, event_type: input.eventType,
      actor_type: "user", actor_id: input.actorUserId, source_type: "manual",
      source_id: input.actorUserId, summary: input.summary,
    });
    if (error) throw new AppError("Falha ao auditar contato", 500, "CRM_TIMELINE_WRITE_ERROR", error);
  }

  async listSegments(workspaceId: string) {
    const { data, error } = await this.db.from("saved_segments").select("*").eq("workspace_id", workspaceId).order("updated_at", { ascending: false });
    if (error) throw new AppError("Falha ao listar segmentos", 500, "CRM_SEGMENT_QUERY_ERROR", error);
    return data ?? [];
  }

  async createSegment(input: { workspaceId: string; name: string; expression: Record<string, unknown>; actorUserId: string }) {
    const { data, error } = await this.db.from("saved_segments").insert({
      workspace_id: input.workspaceId, name: input.name, expression: input.expression, created_by: input.actorUserId,
    }).select("*").single();
    if (error) throw new AppError("Falha ao salvar segmento", 500, "CRM_SEGMENT_CREATE_ERROR", error);
    return data;
  }

  async archiveSegment(workspaceId: string, segmentId: string) {
    const { data, error } = await this.db.from("saved_segments").update({ archived_at: new Date().toISOString() })
      .eq("workspace_id", workspaceId).eq("id", segmentId).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao arquivar segmento", 500, "CRM_SEGMENT_UPDATE_ERROR", error);
    if (!data) throw new AppError("Segmento não encontrado", 404, "CRM_SEGMENT_NOT_FOUND");
    return data;
  }

  async createImport(input: {
    workspaceId: string; actorUserId: string; idempotencyKey: string; sourceHash: string;
    mapping: ContactImportMapping; dedupeRule: ContactDedupeRule; rows: ParsedContactRow[];
  }) {
    const existing = await this.db.from("contact_import_jobs").select("*").eq("workspace_id", input.workspaceId).eq("idempotency_key", input.idempotencyKey).maybeSingle();
    if (existing.error) throw new AppError("Falha ao validar importação", 500, "CRM_IMPORT_QUERY_ERROR", existing.error);
    if (existing.data) return existing.data;
    const { data: job, error } = await this.db.from("contact_import_jobs").insert({
      workspace_id: input.workspaceId, requested_by: input.actorUserId, idempotency_key: input.idempotencyKey,
      source_hash: input.sourceHash, mapping: input.mapping, dedupe_rule: input.dedupeRule,
      total_rows: input.rows.length, valid_rows: input.rows.filter((row) => row.errors.length === 0).length,
      invalid_rows: input.rows.filter((row) => row.errors.length > 0).length,
    }).select("*").single();
    if (error || !job) throw new AppError("Falha ao criar importação", 500, "CRM_IMPORT_CREATE_ERROR", error);
    const { error: rowsError } = await this.db.from("contact_import_rows").insert(input.rows.map((row) => ({
      workspace_id: input.workspaceId, import_job_id: job.id, row_number: row.rowNumber,
      normalized_data: row.data, validation_errors: row.errors,
    })));
    if (rowsError) throw new AppError("Falha ao preparar linhas", 500, "CRM_IMPORT_CREATE_ERROR", rowsError);
    return job;
  }

  async listImportJobs(workspaceId: string) {
    const { data, error } = await this.db.from("contact_import_jobs").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(25);
    if (error) throw new AppError("Falha ao listar importações", 500, "CRM_IMPORT_QUERY_ERROR", error);
    return data ?? [];
  }

  async existingDedupeValues(workspaceId: string, rule: ContactDedupeRule, values: string[]) {
    if (values.length === 0) return new Set<string>();
    if (rule === "external_id") {
      const { data, error } = await this.db.from("contact_identities").select("external_contact_id")
        .eq("workspace_id", workspaceId).in("external_contact_id", values);
      if (error) throw new AppError("Falha ao classificar importação", 500, "CRM_IMPORT_PREVIEW_ERROR", error);
      return new Set((data ?? []).map((item) => String(item.external_contact_id).toLocaleLowerCase("pt-BR")));
    }
    const column = rule === "email" ? "email_normalized" : "phone_e164";
    const { data, error } = await this.db.from("contacts").select(column).eq("workspace_id", workspaceId).in(column, values);
    if (error) throw new AppError("Falha ao classificar importação", 500, "CRM_IMPORT_PREVIEW_ERROR", error);
    return new Set((data ?? []).map((item) => String((item as Record<string, unknown>)[column]).toLocaleLowerCase("pt-BR")));
  }

  async createExport(input: { workspaceId: string; actorUserId: string; idempotencyKey: string; filters: ContactSearchFilters }) {
    const { data, error } = await this.db.from("contact_export_jobs").upsert({
      workspace_id: input.workspaceId, requested_by: input.actorUserId,
      idempotency_key: input.idempotencyKey, filters: input.filters,
    }, { onConflict: "workspace_id,idempotency_key", ignoreDuplicates: true }).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao solicitar exportação", 500, "CRM_EXPORT_CREATE_ERROR", error);
    if (data) return data;
    const existing = await this.db.from("contact_export_jobs").select("*").eq("workspace_id", input.workspaceId).eq("idempotency_key", input.idempotencyKey).single();
    if (existing.error) throw new AppError("Falha ao carregar exportação", 500, "CRM_EXPORT_QUERY_ERROR", existing.error);
    return existing.data;
  }

  async listExportJobs(workspaceId: string) {
    const { data, error } = await this.db.from("contact_export_jobs").select("*").eq("workspace_id", workspaceId).order("created_at", { ascending: false }).limit(25);
    if (error) throw new AppError("Falha ao listar exportações", 500, "CRM_EXPORT_QUERY_ERROR", error);
    return data ?? [];
  }

  async exportDownload(workspaceId: string, exportId: string) {
    const { data: job, error } = await this.db.from("contact_export_jobs").select("*")
      .eq("workspace_id", workspaceId).eq("id", exportId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar exportação", 500, "CRM_EXPORT_QUERY_ERROR", error);
    if (!job || job.status !== "completed" || !job.object_path || new Date(job.expires_at).getTime() <= Date.now()) {
      throw new AppError("Exportação indisponível ou expirada.", 404, "CRM_EXPORT_UNAVAILABLE");
    }
    const signed = await this.db.storage.from("crm-exports").createSignedUrl(job.object_path, 60);
    if (signed.error) throw new AppError("Falha ao assinar exportação", 500, "CRM_EXPORT_SIGN_ERROR", signed.error);
    return { url: signed.data.signedUrl, expiresInSeconds: 60 };
  }

  database() { return this.db; }
}
