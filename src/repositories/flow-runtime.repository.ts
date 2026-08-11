import type { SupabaseClient } from "@supabase/supabase-js";

import type { VariableDefinition } from "../flow/graph-schema.js";
import type {
  ExecutionBundle,
  ExecutionTransition,
  FlowExecutionRecord,
  FlowRuntimeStore,
  StartExecutionInput,
} from "../flow/runtime.js";
import type { RuntimeVariableContext, RuntimeVariableValue } from "../flow/variables.js";
import { AppError } from "../lib/app-error.js";
import type { OutboundCommandRecord } from "../types/domain.js";
import type { ChannelPolicyDecision } from "../services/channel-policy.service.js";

interface TransitionResult {
  execution: FlowExecutionRecord;
  applied: boolean;
}

export interface FlowExecutionJobRecord {
  id: string;
  workspace_id: string;
  execution_id: string;
  job_type: "delay_wake" | "resume_delivery" | "resume_subflow";
  dedupe_key: string;
  attempts: number;
}

function unwrap<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

export class FlowRuntimeRepository implements FlowRuntimeStore {
  constructor(private readonly db: SupabaseClient) {}

  async start(input: StartExecutionInput) {
    const { data, error } = await this.db.rpc("start_flow_execution", {
      p_workspace_id: input.workspaceId,
      p_flow_version_id: input.flowVersionId,
      p_contact_id: input.contactId,
      p_channel_account_id: input.channelAccountId,
      p_start_idempotency_key: input.idempotencyKey,
      p_trigger_id: input.triggerId ?? null,
      p_campaign_id: input.campaignId ?? null,
      p_enrollment_id: input.enrollmentId ?? null,
      p_source_event_id: input.sourceEventId ?? null,
      p_is_test: input.isTest ?? false,
      p_initial_state: input.initialState ?? {},
    });
    if (error) throw new AppError("Falha ao iniciar execução", 500, "FLOW_EXECUTION_START_ERROR", error);
    const execution = unwrap(data) as FlowExecutionRecord | null;
    if (!execution) throw new AppError("Execução não retornada", 500, "FLOW_EXECUTION_START_ERROR");
    return execution;
  }

  async listTestRecipients(workspaceId: string) {
    const { data, error } = await this.db.from("flow_test_recipients")
      .select("id,contact_id,contact_identity_id,channel_account_id,authorized_at,revoked_at,contacts(display_name),contact_identities(username,external_contact_id),channel_accounts(username,connection_status)")
      .eq("workspace_id", workspaceId).order("authorized_at", { ascending: false });
    if (error) throw new AppError("Falha ao listar destinatários de teste", 500, "FLOW_TEST_RECIPIENT_QUERY_ERROR", error);
    return data ?? [];
  }

  async authorizeTestRecipient(input: { workspaceId: string; contactIdentityId: string; actorUserId: string }) {
    const { data: identity, error: identityError } = await this.db.from("contact_identities")
      .select("id,contact_id,channel_account_id")
      .eq("workspace_id", input.workspaceId).eq("id", input.contactIdentityId).maybeSingle();
    if (identityError) throw new AppError("Falha ao validar identidade", 500, "FLOW_TEST_RECIPIENT_QUERY_ERROR", identityError);
    if (!identity) throw new AppError("Identidade não encontrada.", 404, "CONTACT_IDENTITY_NOT_FOUND");
    const existing = await this.db.from("flow_test_recipients").select("*")
      .eq("workspace_id", input.workspaceId).eq("contact_identity_id", identity.id)
      .is("revoked_at", null).maybeSingle();
    if (existing.error) throw new AppError("Falha ao validar autorização", 500, "FLOW_TEST_RECIPIENT_QUERY_ERROR", existing.error);
    if (existing.data) return existing.data;
    const { data, error } = await this.db.from("flow_test_recipients").insert({
      workspace_id: input.workspaceId,
      contact_id: identity.contact_id,
      contact_identity_id: identity.id,
      channel_account_id: identity.channel_account_id,
      authorized_by: input.actorUserId,
    }).select("*").single();
    if (error) throw new AppError("Falha ao autorizar destinatário", 500, "FLOW_TEST_RECIPIENT_CREATE_ERROR", error);
    return data;
  }

  async revokeTestRecipient(input: { workspaceId: string; recipientId: string; actorUserId: string }) {
    const { data, error } = await this.db.from("flow_test_recipients").update({
      revoked_at: new Date().toISOString(), revoked_by: input.actorUserId,
    }).eq("workspace_id", input.workspaceId).eq("id", input.recipientId).is("revoked_at", null)
      .select("*").maybeSingle();
    if (error) throw new AppError("Falha ao revogar destinatário", 500, "FLOW_TEST_RECIPIENT_REVOKE_ERROR", error);
    if (!data) throw new AppError("Autorização ativa não encontrada.", 404, "FLOW_TEST_RECIPIENT_NOT_FOUND");
    return data;
  }

  async controlledTestContext(workspaceId: string, flowId: string, recipientId: string) {
    const [recipientResult, flowResult] = await Promise.all([
      this.db.from("flow_test_recipients").select("contact_id,channel_account_id")
        .eq("workspace_id", workspaceId).eq("id", recipientId).is("revoked_at", null).maybeSingle(),
      this.db.from("flows").select("published_version_id,status")
        .eq("workspace_id", workspaceId).eq("id", flowId).maybeSingle(),
    ]);
    if (recipientResult.error || flowResult.error) {
      throw new AppError("Falha ao preparar teste real", 500, "FLOW_CONTROLLED_TEST_QUERY_ERROR", recipientResult.error ?? flowResult.error);
    }
    if (!recipientResult.data) throw new AppError("Destinatário não está autorizado.", 403, "FLOW_TEST_RECIPIENT_NOT_AUTHORIZED");
    if (!flowResult.data?.published_version_id || flowResult.data.status === "archived") {
      throw new AppError("Publique uma versão ativa antes do teste real.", 409, "FLOW_TEST_REQUIRES_PUBLISHED_VERSION");
    }
    return {
      flowVersionId: flowResult.data.published_version_id,
      contactId: recipientResult.data.contact_id,
      channelAccountId: recipientResult.data.channel_account_id,
    };
  }

  async load(executionId: string): Promise<ExecutionBundle> {
    const executionResult = await this.db.from("flow_executions").select("*").eq("id", executionId).maybeSingle();
    if (executionResult.error) throw new AppError("Falha ao carregar execução", 500, "FLOW_EXECUTION_QUERY_ERROR", executionResult.error);
    if (!executionResult.data) throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND");
    const execution = executionResult.data as FlowExecutionRecord;

    const [versionResult, contactResult, fieldsResult, valuesResult, channelResult, subflowsResult] = await Promise.all([
      this.db.from("flow_versions").select("graph,flow_id").eq("workspace_id", execution.workspace_id)
        .eq("id", execution.flow_version_id).single(),
      this.db.from("contacts").select("display_name,email_normalized,phone_e164")
        .eq("workspace_id", execution.workspace_id).eq("id", execution.contact_id).single(),
      this.db.from("custom_field_definitions").select("id,key,type,is_sensitive")
        .eq("workspace_id", execution.workspace_id).eq("is_archived", false),
      this.db.from("contact_field_values").select("field_definition_id,value")
        .eq("workspace_id", execution.workspace_id).eq("contact_id", execution.contact_id),
      this.db.from("channel_accounts").select("provider,external_account_id")
        .eq("workspace_id", execution.workspace_id).eq("id", execution.channel_account_id).single(),
      this.db.from("flow_versions").select("id,flow_id,graph").eq("workspace_id", execution.workspace_id),
    ]);
    const failed = [versionResult, contactResult, fieldsResult, valuesResult, channelResult, subflowsResult].find((result) => result.error);
    if (failed?.error) throw new AppError("Falha ao montar contexto da execução", 500, "FLOW_CONTEXT_ERROR", failed.error);
    if (!versionResult.data || !contactResult.data || !channelResult.data) {
      throw new AppError("Contexto obrigatório da execução ausente", 500, "FLOW_CONTEXT_INCOMPLETE");
    }

    const valueByDefinition = new Map((valuesResult.data ?? []).map((item) => [item.field_definition_id, item.value]));
    const contactVariables: Record<string, RuntimeVariableValue> = {};
    const variableDefinitions: VariableDefinition[] = [];
    for (const field of fieldsResult.data ?? []) {
      variableDefinitions.push({ path: `contact.${field.key}`, type: field.type, sensitive: field.is_sensitive });
      contactVariables[field.key] = {
        value: valueByDefinition.get(field.id),
        type: field.type,
        sensitive: field.is_sensitive,
      };
    }
    contactVariables.display_name = { value: contactResult.data.display_name, type: "text" };
    contactVariables.email = { value: contactResult.data.email_normalized, type: "email", sensitive: true };
    contactVariables.phone = contactVariables.phone ?? { value: contactResult.data.phone_e164, type: "phone", sensitive: true };
    variableDefinitions.push(
      { path: "contact.display_name", type: "text" },
      { path: "contact.email", type: "email", sensitive: true },
    );

    const stateVariables = (execution.state.execution ?? {}) as Record<string, unknown>;
    const variables: RuntimeVariableContext = {
      system: {
        timestamp: { value: new Date().toISOString(), type: "datetime" },
        workspace_id: { value: execution.workspace_id, type: "text" },
        execution_id: { value: execution.id, type: "text" },
        channel: { value: channelResult.data.provider, type: "text" },
      },
      contact: contactVariables,
      campaign: {
        id: { value: execution.campaign_id, type: "text" },
        enrollment_id: { value: execution.enrollment_id, type: "text" },
      },
      execution: Object.fromEntries(Object.entries(stateVariables).map(([key, value]) => [key, { value }])),
      event: {},
      webhook: {},
    };
    return {
      execution,
      graph: versionResult.data.graph,
      variables,
      variableDefinitions,
      currentFlowId: versionResult.data.flow_id,
      subflowVersions: (subflowsResult.data ?? []).map((version) => ({
        id: version.id, flowId: version.flow_id, graph: version.graph,
      })),
    };
  }

  async apply(transition: ExecutionTransition) {
    const rpc = transition.actions ? "apply_flow_action_transition"
      : transition.wake ? "schedule_flow_execution_wake"
      : transition.handoff ? "request_flow_handoff"
      : transition.handoffResolution ? "resolve_flow_handoff"
      : "apply_flow_execution_transition";
    const core = {
      p_workspace_id: transition.workspaceId,
      p_execution_id: transition.executionId,
      p_expected_lock_version: transition.expectedLockVersion,
      p_idempotency_key: transition.idempotencyKey,
      p_node_id: transition.nodeId,
      p_next_node_id: transition.nextNodeId,
      p_state: transition.state,
      p_output_summary: transition.outputSummary ?? {},
    };
    const parameters = transition.actions ? {
      ...core,
      p_event_type: transition.eventType,
      p_input_summary: transition.inputSummary ?? {},
      p_operations: transition.actions,
    } : transition.wake ? {
      ...core,
      p_wake_at: transition.wake.at,
      p_wait_reason: transition.wake.reason,
      p_dedupe_key: transition.wake.dedupeKey,
    } : transition.handoff ? {
      ...core,
      p_reason: transition.handoff.reason,
      p_queue: transition.handoff.queue,
    } : transition.handoffResolution ? {
      ...core,
      p_event_type: transition.eventType,
      p_next_status: transition.nextStatus,
      p_actor_user_id: transition.handoffResolution.actorUserId,
      p_command_id: transition.handoffResolution.commandId,
      p_resolution: transition.handoffResolution.resolution,
    } : {
      ...core,
      p_event_type: transition.eventType,
      p_next_status: transition.nextStatus,
      p_source_event_id: transition.sourceEventId ?? null,
      p_input_summary: transition.inputSummary ?? {},
      p_error_code: transition.errorCode ?? null,
      p_message_body: transition.message?.body ?? null,
      p_message_kind: transition.message?.kind ?? null,
      p_logical_message_key: transition.message?.logicalKey ?? null,
      p_field_key: transition.fieldWrite?.key ?? null,
      p_field_value: transition.fieldWrite?.value ?? null,
      p_wait_reason: null,
      p_wake_at: null,
      p_completion_reason: transition.completionReason ?? null,
    };
    const { data, error } = await this.db.rpc(rpc, parameters);
    if (error) {
      if (error.code === "40001" || `${error.message}`.includes("FLOW_EXECUTION_REVISION_CONFLICT")) {
        throw new AppError("A execução avançou em outro worker.", 409, "FLOW_EXECUTION_REVISION_CONFLICT");
      }
      throw new AppError("Falha ao aplicar transição", 500, "FLOW_TRANSITION_ERROR", error);
    }
    const result = data as unknown as TransitionResult | null;
    if (!result?.execution) throw new AppError("Transição não retornada", 500, "FLOW_TRANSITION_ERROR");
    return result;
  }

  async startSubflow(transition: ExecutionTransition) {
    if (!transition.subflow) throw new AppError("Configuração de subfluxo ausente", 500, "SUBFLOW_CONFIG_MISSING");
    const { data, error } = await this.db.rpc("start_flow_subflow", {
      p_workspace_id: transition.workspaceId,
      p_parent_execution_id: transition.executionId,
      p_expected_lock_version: transition.expectedLockVersion,
      p_idempotency_key: transition.idempotencyKey,
      p_node_id: transition.nodeId,
      p_next_node_id: transition.nextNodeId,
      p_flow_version_id: transition.subflow.flowVersionId,
      p_initial_state: transition.subflow.initialState,
      p_output_summary: transition.outputSummary ?? {},
    });
    if (error) throw new AppError("Falha ao iniciar subfluxo", 500, "SUBFLOW_START_ERROR", error);
    const result = data as unknown as {
      parent?: FlowExecutionRecord;
      child?: FlowExecutionRecord;
      applied?: boolean;
    } | null;
    if (!result?.parent || !result.child) throw new AppError("Subfluxo não retornado", 500, "SUBFLOW_START_ERROR");
    return { parent: result.parent, child: result.child, applied: result.applied === true };
  }

  async listEvents(workspaceId: string, executionId: string) {
    const { data, error } = await this.db.from("execution_events").select("*")
      .eq("workspace_id", workspaceId).eq("execution_id", executionId).order("sequence");
    if (error) throw new AppError("Falha ao carregar ledger", 500, "FLOW_LEDGER_QUERY_ERROR", error);
    return data ?? [];
  }

  async evaluateChannelPolicy(command: OutboundCommandRecord): Promise<ChannelPolicyDecision> {
    const { data, error } = await this.db.rpc("evaluate_instagram_outbound_policy", {
      p_workspace_id: command.workspace_id,
      p_contact_id: command.contact_id,
      p_ig_account_id: command.ig_account_id,
      p_command_type: command.command_type,
      p_comment_id: command.comment_id,
    });
    if (error) throw new AppError("Falha ao avaliar canal", 500, "CHANNEL_POLICY_ERROR", error);
    const result = unwrap(data) as { decision?: string; reason?: string; rule_version?: string } | null;
    if (!result) throw new AppError("Decisão de canal ausente", 500, "CHANNEL_POLICY_ERROR");
    return {
      decision: result.decision as ChannelPolicyDecision["decision"],
      reason: result.reason ?? "unknown",
      ruleVersion: result.rule_version ?? "instagram-v1",
    };
  }

  async claimJobs(limit: number) {
    const { data, error } = await this.db.rpc("claim_flow_execution_jobs", { p_limit: limit });
    if (error) throw new AppError("Falha ao reservar jobs de fluxo", 500, "FLOW_JOB_CLAIM_ERROR", error);
    return (data ?? []) as FlowExecutionJobRecord[];
  }

  async completeJob(jobId: string) {
    const { error } = await this.db.rpc("complete_flow_execution_job", { p_job_id: jobId });
    if (error) throw new AppError("Falha ao concluir job de fluxo", 500, "FLOW_JOB_UPDATE_ERROR", error);
  }

  async failJob(jobId: string, message: string) {
    const { error } = await this.db.rpc("fail_flow_execution_job", {
      p_job_id: jobId,
      p_error: message.slice(0, 2_000),
      p_max_attempts: 8,
    });
    if (error) throw new AppError("Falha ao reagendar job de fluxo", 500, "FLOW_JOB_UPDATE_ERROR", error);
  }
}
