import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";

export interface InboxFilters {
  status?: "open" | "pending" | "closed" | "blocked";
  unassigned?: boolean; assignedTo?: string; tagId?: string; from?: string; to?: string;
  cursorAt?: string; cursorId?: string; limit?: number;
}

function first<T>(data: T | T[] | null) { return Array.isArray(data) ? data[0] ?? null : data; }

export class InboxRepository {
  constructor(private readonly db: SupabaseClient) {}

  async list(workspaceId: string, userId: string, filters: InboxFilters) {
    const { data, error } = await this.db.rpc("list_inbox_conversations", {
      p_workspace_id: workspaceId, p_user_id: userId, p_status: filters.status ?? null,
      p_unassigned: filters.unassigned ?? false, p_assigned_to: filters.assignedTo ?? null,
      p_tag_id: filters.tagId ?? null, p_from: filters.from ?? null, p_to: filters.to ?? null,
      p_cursor_at: filters.cursorAt ?? null, p_cursor_id: filters.cursorId ?? null, p_limit: filters.limit ?? 25,
    });
    if (error) throw new AppError("Falha ao listar conversas", 500, "INBOX_LIST_ERROR", error);
    const items = (data ?? []).map((item: { conversation: unknown }) => item.conversation);
    const last = data?.at(-1);
    return { items, nextCursor: last ? { at: last.cursor_at as string, id: last.cursor_id as string } : null };
  }

  async get(workspaceId: string, conversationId: string) {
    const { data, error } = await this.db.from("conversations")
      .select("*,contacts(id,display_name,email_normalized,phone_e164,status),channel_accounts(id,provider,username,external_account_id,connection_status)")
      .eq("workspace_id", workspaceId).eq("id", conversationId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar conversa", 500, "INBOX_QUERY_ERROR", error);
    if (!data) throw new AppError("Conversa não encontrada", 404, "CONVERSATION_NOT_FOUND");
    return data;
  }

  async transcript(workspaceId: string, conversationId: string, cursorAt?: string, cursorId?: string, limit = 40) {
    await this.get(workspaceId, conversationId);
    let messageQuery = this.db.from("messages").select("*").eq("workspace_id", workspaceId).eq("conversation_id", conversationId);
    let noteQuery = this.db.from("conversation_notes").select("*").eq("workspace_id", workspaceId).eq("conversation_id", conversationId);
    let auditQuery = this.db.from("conversation_audit_events").select("*").eq("workspace_id", workspaceId).eq("conversation_id", conversationId);
    if (cursorAt) {
      messageQuery = messageQuery.lte("created_at", cursorAt);
      noteQuery = noteQuery.lte("created_at", cursorAt);
      auditQuery = auditQuery.lte("created_at", cursorAt);
    }
    const [messages, notes, audit] = await Promise.all([
      messageQuery.order("created_at", { ascending: false }).limit(limit),
      noteQuery.order("created_at", { ascending: false }).limit(limit),
      auditQuery.order("created_at", { ascending: false }).limit(limit),
    ]);
    const failure = [messages, notes, audit].find((result) => result.error);
    if (failure?.error) throw new AppError("Falha ao carregar transcript", 500, "INBOX_TRANSCRIPT_ERROR", failure.error);
    const providerIds = (messages.data ?? []).map((message) => message.provider_message_id).filter(Boolean);
    const media = providerIds.length > 0
      ? await this.db.from("lead_media").select("id,provider_message_id,media_type,capture_status,storage_path").eq("workspace_id", workspaceId).in("provider_message_id", providerIds)
      : { data: [], error: null };
    if (media.error) throw new AppError("Falha ao carregar mídias", 500, "INBOX_MEDIA_ERROR", media.error);
    const mediaByProvider = new Map((media.data ?? []).map((asset) => [asset.provider_message_id, asset]));
    const items = [
      ...(messages.data ?? []).map((message) => ({ ...message, kind: "message", media: mediaByProvider.get(message.provider_message_id) ?? null })),
      ...(notes.data ?? []).map((note) => ({ ...note, kind: "note", content: { type: "note", text: note.body }, sender_type: "system", status: "internal" })),
      ...(audit.data ?? []).map((event) => ({ ...event, kind: "system", content: { type: "system", action: event.action, previous: event.previous_value, next: event.new_value }, sender_type: "system", status: "internal" })),
    ].filter((item) => !cursorAt || item.created_at < cursorAt || (item.created_at === cursorAt && item.id < (cursorId ?? "")))
      .sort((left, right) => right.created_at.localeCompare(left.created_at) || right.id.localeCompare(left.id)).slice(0, limit);
    const last = items.at(-1);
    return { items, nextCursor: items.length === limit && last ? { at: last.created_at, id: last.id } : null };
  }

  async markRead(workspaceId: string, conversationId: string, userId: string) {
    await this.get(workspaceId, conversationId);
    const { error } = await this.db.from("conversation_reads").upsert({
      workspace_id: workspaceId, conversation_id: conversationId, user_id: userId, last_read_at: new Date().toISOString(),
    }, { onConflict: "conversation_id,user_id" });
    if (error) throw new AppError("Falha ao marcar leitura", 500, "INBOX_READ_ERROR", error);
  }

  async control(input: {
    workspaceId: string; conversationId: string; expectedRevision: number; actorUserId: string; commandId: string;
    status?: "open" | "pending" | "closed" | "blocked"; assignedTo?: string | null; assignmentProvided?: boolean;
    automationStatus?: "active" | "paused_by_human" | "paused_policy" | "none"; pauseReason?: string;
  }) {
    const { data, error } = await this.db.rpc("update_conversation_control", {
      p_workspace_id: input.workspaceId, p_conversation_id: input.conversationId,
      p_expected_revision: input.expectedRevision, p_actor_user_id: input.actorUserId,
      p_command_id: input.commandId, p_status: input.status ?? null,
      p_assigned_to: input.assignedTo ?? null, p_assignment_provided: input.assignmentProvided ?? false,
      p_automation_status: input.automationStatus ?? null, p_pause_reason: input.pauseReason ?? null,
    });
    if (error) {
      const detail = `${error.message} ${error.details ?? ""}`;
      if (error.code === "40001" || detail.includes("CONVERSATION_REVISION_CONFLICT")) {
        throw new AppError("A conversa mudou em outra sessão.", 409, "CONVERSATION_REVISION_CONFLICT", { current: await this.get(input.workspaceId, input.conversationId) }, true);
      }
      if (detail.includes("ASSIGNEE_NOT_ELIGIBLE")) throw new AppError("Membro não está elegível para atribuição.", 409, "ASSIGNEE_NOT_ELIGIBLE");
      throw new AppError("Falha ao atualizar conversa", 500, "INBOX_CONTROL_ERROR", error);
    }
    return first(data);
  }

  async addNote(input: { workspaceId: string; conversationId: string; body: string; actorUserId: string }) {
    await this.get(input.workspaceId, input.conversationId);
    const { data, error } = await this.db.from("conversation_notes").insert({
      workspace_id: input.workspaceId, conversation_id: input.conversationId,
      body: input.body, created_by: input.actorUserId,
    }).select("*").single();
    if (error) throw new AppError("Falha ao salvar nota", 500, "INBOX_NOTE_ERROR", error);
    return data;
  }

  async policyDecision(workspaceId: string, conversationId: string) {
    const conversation = await this.get(workspaceId, conversationId);
    const contact = conversation.contacts as unknown as { id: string };
    const channel = conversation.channel_accounts as unknown as { external_account_id: string };
    const { data, error } = await this.db.rpc("evaluate_instagram_outbound_policy", {
      p_workspace_id: workspaceId, p_contact_id: contact.id, p_ig_account_id: channel.external_account_id,
      p_command_type: "text", p_comment_id: null,
    });
    if (error) throw new AppError("Falha ao avaliar política", 500, "INBOX_POLICY_ERROR", error);
    return first(data);
  }

  async queueHumanReply(input: { workspaceId: string; conversationId: string; actorUserId: string; logicalMessageKey: string; body: string }) {
    const { data, error } = await this.db.rpc("queue_human_inbox_reply", {
      p_workspace_id: input.workspaceId, p_conversation_id: input.conversationId,
      p_actor_user_id: input.actorUserId, p_logical_message_key: input.logicalMessageKey, p_body: input.body,
    });
    if (error) {
      if (`${error.message}`.includes("HUMAN_REPLY_POLICY_BLOCKED")) throw new AppError("O canal bloqueou este envio.", 409, "HUMAN_REPLY_POLICY_BLOCKED");
      throw new AppError("Falha ao enfileirar resposta", 500, "INBOX_REPLY_ERROR", error);
    }
    return { commandId: data as string, logicalMessageKey: input.logicalMessageKey };
  }

  async contactVariables(workspaceId: string, conversationId: string) {
    const conversation = await this.get(workspaceId, conversationId);
    const contact = conversation.contacts as unknown as { id: string; display_name: string | null; email_normalized: string | null; phone_e164: string | null };
    const { data, error } = await this.db.from("contact_field_values")
      .select("value,custom_field_definitions(key,type,is_sensitive)").eq("workspace_id", workspaceId).eq("contact_id", contact.id);
    if (error) throw new AppError("Falha ao carregar variáveis", 500, "INBOX_VARIABLE_ERROR", error);
    return { contact, fields: data ?? [] };
  }

  async publishedFlowContext(workspaceId: string, conversationId: string, flowId: string) {
    const conversation = await this.get(workspaceId, conversationId);
    const { data: flow, error } = await this.db.from("flows").select("published_version_id,status")
      .eq("workspace_id", workspaceId).eq("id", flowId).maybeSingle();
    if (error) throw new AppError("Falha ao carregar fluxo", 500, "INBOX_FLOW_ERROR", error);
    if (!flow?.published_version_id || flow.status === "archived") throw new AppError("Fluxo publicado indisponível", 409, "INBOX_FLOW_UNAVAILABLE");
    return { flowVersionId: flow.published_version_id, contactId: conversation.contact_id as string, channelAccountId: conversation.channel_account_id as string };
  }

  async attachExecution(workspaceId: string, conversationId: string, executionId: string) {
    const { error } = await this.db.from("flow_executions").update({ conversation_id: conversationId })
      .eq("workspace_id", workspaceId).eq("id", executionId);
    if (error) throw new AppError("Falha ao vincular execução", 500, "INBOX_FLOW_ATTACH_ERROR", error);
  }

  async quickReplies(workspaceId: string, includeArchived = false) {
    let query = this.db.from("quick_replies").select("*").eq("workspace_id", workspaceId);
    if (!includeArchived) query = query.is("archived_at", null);
    const { data, error } = await query.order("sort_order").order("name");
    if (error) throw new AppError("Falha ao listar respostas rápidas", 500, "QUICK_REPLY_QUERY_ERROR", error);
    return data ?? [];
  }

  async createQuickReply(input: { workspaceId: string; name: string; shortcut: string; body: string; sortOrder: number; actorUserId: string }) {
    const { data, error } = await this.db.from("quick_replies").insert({ workspace_id: input.workspaceId,
      name: input.name, shortcut: input.shortcut, body: input.body, sort_order: input.sortOrder, created_by: input.actorUserId }).select("*").single();
    if (error) throw new AppError("Nome ou atalho já está em uso.", 409, "QUICK_REPLY_CONFLICT", error);
    return data;
  }

  async updateQuickReply(input: { workspaceId: string; replyId: string; name?: string; shortcut?: string; body?: string; sortOrder?: number; archived?: boolean; actorUserId: string }) {
    const { data, error } = await this.db.from("quick_replies").update({
      ...(input.name !== undefined ? { name: input.name } : {}), ...(input.shortcut !== undefined ? { shortcut: input.shortcut } : {}),
      ...(input.body !== undefined ? { body: input.body } : {}), ...(input.sortOrder !== undefined ? { sort_order: input.sortOrder } : {}),
      ...(input.archived !== undefined ? { archived_at: input.archived ? new Date().toISOString() : null } : {}), updated_by: input.actorUserId,
    }).eq("workspace_id", input.workspaceId).eq("id", input.replyId).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao atualizar resposta rápida", 500, "QUICK_REPLY_UPDATE_ERROR", error);
    if (!data) throw new AppError("Resposta rápida não encontrada", 404, "QUICK_REPLY_NOT_FOUND");
    return data;
  }
}
