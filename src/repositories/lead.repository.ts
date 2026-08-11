import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import { DependencyNotReadyError } from "../lib/dependency-not-ready.js";
import type {
  ConversationStep,
  InstagramUser,
  Lead,
  LeadStatus,
  QuestionKey,
} from "../types/domain.js";

interface CommentTriggerInput {
  commentId: string;
  igAccountId: string;
  mediaId?: string;
  username?: string;
  keyword: string;
}

interface CommentTrigger {
  id: string;
  comment_id: string;
  status: "processing" | "sent" | "ignored" | "failed";
  recipient_igsid: string | null;
  provider_message_id: string | null;
}

export class LeadRepository {
  constructor(private readonly db: SupabaseClient) {}

  async upsertInstagramUser(input: {
    igAccountId: string;
    scopedUserId: string;
    username?: string;
  }) {
    const { data, error } = await this.db
      .from("instagram_users")
      .upsert(
        {
          ig_account_id: input.igAccountId,
          instagram_scoped_user_id: input.scopedUserId,
          ...(input.username ? { username: input.username } : {}),
          last_interaction_at: new Date().toISOString(),
        },
        { onConflict: "ig_account_id,instagram_scoped_user_id" },
      )
      .select("id,ig_account_id,instagram_scoped_user_id,username")
      .single();

    if (error) {
      throw new AppError("Falha ao salvar usuário do Instagram", 500, "USER_UPSERT_ERROR", error);
    }
    return data as InstagramUser;
  }

  async findLeadByScopedUser(igAccountId: string, scopedUserId: string) {
    const { data, error } = await this.db
      .from("leads")
      .select("*,instagram_users!inner(ig_account_id,instagram_scoped_user_id)")
      .eq("instagram_users.ig_account_id", igAccountId)
      .eq("instagram_users.instagram_scoped_user_id", scopedUserId)
      .maybeSingle();

    if (error) {
      throw new AppError("Falha ao buscar lead", 500, "LEAD_QUERY_ERROR", error);
    }
    return data as (Lead & { instagram_users: Record<string, string> }) | null;
  }

  async ensureLead(input: {
    instagramUserId: string;
    commentId: string;
    mediaId?: string;
    keyword: string;
  }) {
    const { data, error } = await this.db
      .from("leads")
      .upsert(
        {
          instagram_user_id: input.instagramUserId,
          source_comment_id: input.commentId,
          source_media_id: input.mediaId ?? null,
          keyword: input.keyword,
        },
        { onConflict: "instagram_user_id", ignoreDuplicates: true },
      )
      .select("*")
      .maybeSingle();

    if (error) {
      throw new AppError("Falha ao criar lead", 500, "LEAD_CREATE_ERROR", error);
    }
    if (data) return data as Lead;

    const existing = await this.findLeadByUserId(input.instagramUserId);
    if (!existing) {
      throw new AppError("Lead não foi localizado após upsert", 500, "LEAD_CREATE_ERROR");
    }
    return existing;
  }

  async findLeadByUserId(instagramUserId: string) {
    const { data, error } = await this.db
      .from("leads")
      .select("*")
      .eq("instagram_user_id", instagramUserId)
      .maybeSingle();

    if (error) {
      throw new AppError("Falha ao buscar lead", 500, "LEAD_QUERY_ERROR", error);
    }
    return data as Lead | null;
  }

  async hasPotentialPendingCommentTrigger(igAccountId: string, scopedUserId: string) {
    const { data: linked, error: linkedError } = await this.db
      .from("comment_triggers")
      .select("id")
      .eq("ig_account_id", igAccountId)
      .eq("recipient_igsid", scopedUserId)
      .in("status", ["processing", "sent"])
      .limit(1);
    if (linkedError) {
      throw new AppError(
        "Falha ao verificar dependência da mensagem",
        500,
        "COMMENT_TRIGGER_ERROR",
        linkedError,
      );
    }
    if ((linked ?? []).length > 0) return true;

    const recentThreshold = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data: pending, error: pendingError } = await this.db
      .from("comment_triggers")
      .select("id")
      .eq("ig_account_id", igAccountId)
      .eq("status", "processing")
      .is("recipient_igsid", null)
      .gte("created_at", recentThreshold)
      .limit(1);
    if (pendingError) {
      throw new AppError(
        "Falha ao verificar dependência da mensagem",
        500,
        "COMMENT_TRIGGER_ERROR",
        pendingError,
      );
    }
    return (pending ?? []).length > 0;
  }

  async recordAnswer(input: {
    leadId: string;
    expectedStep: ConversationStep;
    questionKey: QuestionKey;
    answer: string;
    providerMessageId: string;
    responseText: string;
    responseKind: "question" | "instructions";
  }) {
    const { data, error } = await this.db.rpc("record_lead_answer", {
      p_lead_id: input.leadId,
      p_expected_step: input.expectedStep,
      p_question_key: input.questionKey,
      p_answer: input.answer,
      p_provider_message_id: input.providerMessageId,
      p_response_text: input.responseText,
      p_response_kind: input.responseKind,
    });

    if (error) {
      if (`${error.message} ${error.details ?? ""}`.includes("STEP_CONFLICT")) {
        throw new DependencyNotReadyError("Estado da conversa mudou; o evento será reavaliado");
      }
      throw new AppError("Falha ao salvar resposta", 500, "ANSWER_SAVE_ERROR", error);
    }

    const lead = Array.isArray(data) ? data[0] : data;
    if (!lead) {
      throw new AppError("Lead não encontrado ao salvar resposta", 404, "LEAD_NOT_FOUND");
    }
    return lead as Lead;
  }

  async recordProof(input: {
    leadId: string;
    expectedStep: ConversationStep;
    providerMessageId: string;
    attachments: Array<{ type: string; url?: string }>;
    responseText: string;
  }) {
    const { data, error } = await this.db.rpc("record_lead_proof", {
      p_lead_id: input.leadId,
      p_expected_step: input.expectedStep,
      p_provider_message_id: input.providerMessageId,
      p_attachments: input.attachments,
      p_response_text: input.responseText,
    });

    if (error) {
      if (`${error.message} ${error.details ?? ""}`.includes("STEP_CONFLICT")) {
        throw new DependencyNotReadyError("Comprovante recebido antes do passo esperado");
      }
      throw new AppError("Falha ao atualizar prova do lead", 500, "PROOF_SAVE_ERROR", error);
    }
    const lead = Array.isArray(data) ? data[0] : data;
    return lead as Lead;
  }

  async queuePrivateReply(input: {
    triggerId: string;
    leadId?: string;
    igAccountId: string;
    commentId: string;
    body: string;
  }) {
    const { error } = await this.db.rpc("queue_private_reply", {
      p_trigger_id: input.triggerId,
      p_lead_id: input.leadId ?? null,
      p_ig_account_id: input.igAccountId,
      p_comment_id: input.commentId,
      p_body: input.body,
    });
    if (error) {
      throw new AppError("Falha ao enfileirar Private Reply", 500, "OUTBOX_QUEUE_ERROR", error);
    }
  }

  async ensureInboundResponseQueued(providerMessageId: string) {
    const { error } = await this.db.rpc("ensure_inbound_response_outbox", {
      p_provider_message_id: providerMessageId,
    });
    if (error) {
      throw new AppError("Falha ao enfileirar resposta", 500, "OUTBOX_QUEUE_ERROR", error);
    }
  }

  async getInboundMessage(providerMessageId: string) {
    const { data, error } = await this.db
      .from("inbound_messages")
      .select("*")
      .eq("provider_message_id", providerMessageId)
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao buscar mensagem recebida", 500, "INBOUND_MESSAGE_ERROR", error);
    }
    return data as {
      provider_message_id: string;
      response_text: string | null;
      response_kind: "question" | "instructions" | "acknowledgement" | null;
      response_message_id: string | null;
      responded_at: string | null;
    } | null;
  }

  async startInboundMessage(input: {
    leadId: string;
    providerMessageId: string;
    senderId: string;
    messageText?: string;
    messageType: "text" | "image" | "other";
  }) {
    const { error } = await this.db.from("inbound_messages").upsert(
      {
        lead_id: input.leadId,
        provider_message_id: input.providerMessageId,
        sender_igsid: input.senderId,
        message_text: input.messageText ?? null,
        message_type: input.messageType,
      },
      { onConflict: "provider_message_id", ignoreDuplicates: true },
    );
    if (error) {
      throw new AppError("Falha ao registrar mensagem recebida", 500, "INBOUND_MESSAGE_ERROR", error);
    }
  }

  async prepareInboundResponse(
    providerMessageId: string,
    text: string,
    kind: "question" | "instructions" | "acknowledgement",
  ) {
    const { error } = await this.db.rpc("prepare_inbound_response_with_outbox", {
      p_provider_message_id: providerMessageId,
      p_response_text: text,
      p_response_kind: kind,
    });
    if (error) {
      throw new AppError("Falha ao preparar resposta", 500, "INBOUND_MESSAGE_ERROR", error);
    }
  }

  async markInboundResponded(providerMessageId: string, responseMessageId: string) {
    const { error } = await this.db
      .from("inbound_messages")
      .update({
        response_message_id: responseMessageId,
        responded_at: new Date().toISOString(),
      })
      .eq("provider_message_id", providerMessageId);
    if (error) {
      throw new AppError("Falha ao concluir mensagem recebida", 500, "INBOUND_MESSAGE_ERROR", error);
    }
  }

  async createCommentTrigger(input: CommentTriggerInput) {
    const { error } = await this.db.from("comment_triggers").upsert(
      {
        comment_id: input.commentId,
        ig_account_id: input.igAccountId,
        media_id: input.mediaId ?? null,
        username: input.username ?? null,
        keyword: input.keyword,
      },
      { onConflict: "comment_id", ignoreDuplicates: true },
    );
    if (error) {
      throw new AppError("Falha ao registrar comentário", 500, "COMMENT_TRIGGER_ERROR", error);
    }

    return this.getCommentTrigger(input.commentId);
  }

  async getCommentTrigger(commentId: string) {
    const { data, error } = await this.db
      .from("comment_triggers")
      .select("id,comment_id,status,recipient_igsid,provider_message_id")
      .eq("comment_id", commentId)
      .single();
    if (error) {
      throw new AppError("Falha ao buscar comentário", 500, "COMMENT_TRIGGER_ERROR", error);
    }
    return data as CommentTrigger;
  }

  async markCommentSent(triggerId: string, recipientId: string, messageId: string) {
    const { error } = await this.db
      .from("comment_triggers")
      .update({
        status: "sent",
        recipient_igsid: recipientId,
        provider_message_id: messageId,
        sent_at: new Date().toISOString(),
        last_error: null,
      })
      .eq("id", triggerId);
    if (error) {
      throw new AppError("Falha ao concluir comentário", 500, "COMMENT_TRIGGER_ERROR", error);
    }
  }

  async recordCommentDelivery(triggerId: string, recipientId: string, messageId: string) {
    const { error } = await this.db
      .from("comment_triggers")
      .update({
        recipient_igsid: recipientId,
        provider_message_id: messageId,
        sent_at: new Date().toISOString(),
        last_error: null,
      })
      .eq("id", triggerId);
    if (error) {
      throw new AppError("Falha ao registrar envio do comentário", 500, "COMMENT_TRIGGER_ERROR", error);
    }
  }

  async markCommentIgnored(triggerId: string) {
    const { error } = await this.db
      .from("comment_triggers")
      .update({ status: "ignored" })
      .eq("id", triggerId);
    if (error) {
      throw new AppError("Falha ao ignorar comentário", 500, "COMMENT_TRIGGER_ERROR", error);
    }
  }

  async markCommentFailed(triggerId: string, message: string) {
    const { error } = await this.db
      .from("comment_triggers")
      .update({ status: "failed", last_error: message.slice(0, 2_000) })
      .eq("id", triggerId);
    if (error) {
      throw new AppError("Falha ao registrar erro do comentário", 500, "COMMENT_TRIGGER_ERROR", error);
    }
  }

  async logOutboundMessage(input: {
    leadId?: string;
    kind: "private_reply" | "question" | "instructions" | "acknowledgement";
    recipientId: string;
    providerMessageId: string;
    text: string;
  }) {
    const { error } = await this.db.from("outbound_messages").insert({
      lead_id: input.leadId ?? null,
      kind: input.kind,
      recipient_igsid: input.recipientId,
      provider_message_id: input.providerMessageId,
      body: input.text,
    });
    if (error) {
      throw new AppError("Falha ao auditar mensagem", 500, "MESSAGE_AUDIT_ERROR", error);
    }
  }

  async listLeads(input: { status?: LeadStatus; search?: string; page: number; limit: number }) {
    let query = this.db
      .from("leads")
      .select(
        "*,instagram_users(id,instagram_scoped_user_id,username),lead_answers(question_key,answer,answered_at),lead_media(id,media_type,storage_path,capture_status,capture_error,received_at)",
        { count: "exact" },
      )
      .order("created_at", { ascending: false })
      .range((input.page - 1) * input.limit, input.page * input.limit - 1);

    if (input.status) query = query.eq("status", input.status);
    if (input.search) {
      const safeSearch = input.search.replace(/[%_,()]/g, "");
      query = query.or(
        `full_name.ilike.%${safeSearch}%,whatsapp.ilike.%${safeSearch}%,city.ilike.%${safeSearch}%`,
      );
    }

    const { data, count, error } = await query;
    if (error) {
      throw new AppError("Falha ao listar leads", 500, "LEAD_LIST_ERROR", error);
    }
    return { data: data ?? [], total: count ?? 0, page: input.page, limit: input.limit };
  }

  async changeStatus(input: {
    leadId: string;
    status: LeadStatus;
    note?: string;
    changedBy?: string;
  }) {
    const { data: current, error: currentError } = await this.db
      .from("leads")
      .select("status")
      .eq("id", input.leadId)
      .maybeSingle();
    if (currentError) {
      throw new AppError("Falha ao buscar lead", 500, "LEAD_QUERY_ERROR", currentError);
    }
    if (!current) {
      throw new AppError("Lead não encontrado", 404, "LEAD_NOT_FOUND");
    }

    const { data, error } = await this.db
      .from("leads")
      .update({ status: input.status })
      .eq("id", input.leadId)
      .select("*")
      .single();
    if (error) {
      throw new AppError("Falha ao alterar status", 500, "LEAD_STATUS_ERROR", error);
    }

    const { error: historyError } = await this.db.from("lead_status_history").insert({
      lead_id: input.leadId,
      previous_status: current.status,
      new_status: input.status,
      note: input.note ?? null,
      changed_by: input.changedBy ?? "internal_api",
    });
    if (historyError) {
      throw new AppError("Status alterado, mas o histórico falhou", 500, "STATUS_HISTORY_ERROR", historyError);
    }

    return data as Lead;
  }

  async getDashboardStats() {
    const statuses: LeadStatus[] = [
      "collecting",
      "awaiting_proof",
      "awaiting_validation",
      "validated",
      "rejected",
      "disqualified",
    ];
    const countFor = async (status?: LeadStatus) => {
      let query = this.db.from("leads").select("id", { count: "exact", head: true });
      if (status) query = query.eq("status", status);
      const { count, error } = await query;
      if (error) throw new AppError("Falha ao calcular indicadores", 500, "STATS_ERROR", error);
      return count ?? 0;
    };

    const [total, ...counts] = await Promise.all([
      countFor(),
      ...statuses.map((status) => countFor(status)),
    ]);
    return {
      total,
      byStatus: Object.fromEntries(statuses.map((status, index) => [status, counts[index] ?? 0])),
    };
  }
}
