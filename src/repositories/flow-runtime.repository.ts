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

interface TransitionResult {
  execution: FlowExecutionRecord;
  applied: boolean;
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

  async load(executionId: string): Promise<ExecutionBundle> {
    const executionResult = await this.db.from("flow_executions").select("*").eq("id", executionId).maybeSingle();
    if (executionResult.error) throw new AppError("Falha ao carregar execução", 500, "FLOW_EXECUTION_QUERY_ERROR", executionResult.error);
    if (!executionResult.data) throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND");
    const execution = executionResult.data as FlowExecutionRecord;

    const [versionResult, contactResult, fieldsResult, valuesResult, channelResult] = await Promise.all([
      this.db.from("flow_versions").select("graph").eq("workspace_id", execution.workspace_id)
        .eq("id", execution.flow_version_id).single(),
      this.db.from("contacts").select("display_name,email_normalized,phone_e164")
        .eq("workspace_id", execution.workspace_id).eq("id", execution.contact_id).single(),
      this.db.from("custom_field_definitions").select("id,key,type,is_sensitive")
        .eq("workspace_id", execution.workspace_id).eq("is_archived", false),
      this.db.from("contact_field_values").select("field_definition_id,value")
        .eq("workspace_id", execution.workspace_id).eq("contact_id", execution.contact_id),
      this.db.from("channel_accounts").select("provider,external_account_id")
        .eq("workspace_id", execution.workspace_id).eq("id", execution.channel_account_id).single(),
    ]);
    const failed = [versionResult, contactResult, fieldsResult, valuesResult, channelResult].find((result) => result.error);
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
    return { execution, graph: versionResult.data.graph, variables, variableDefinitions };
  }

  async apply(transition: ExecutionTransition) {
    const { data, error } = await this.db.rpc("apply_flow_execution_transition", {
      p_workspace_id: transition.workspaceId,
      p_execution_id: transition.executionId,
      p_expected_lock_version: transition.expectedLockVersion,
      p_idempotency_key: transition.idempotencyKey,
      p_event_type: transition.eventType,
      p_node_id: transition.nodeId,
      p_next_node_id: transition.nextNodeId,
      p_next_status: transition.nextStatus,
      p_state: transition.state,
      p_source_event_id: transition.sourceEventId ?? null,
      p_input_summary: transition.inputSummary ?? {},
      p_output_summary: transition.outputSummary ?? {},
      p_error_code: transition.errorCode ?? null,
      p_message_body: transition.message?.body ?? null,
      p_message_kind: transition.message?.kind ?? null,
      p_logical_message_key: transition.message?.logicalKey ?? null,
      p_field_key: transition.fieldWrite?.key ?? null,
      p_field_value: transition.fieldWrite?.value ?? null,
      p_wait_reason: null,
      p_wake_at: null,
      p_completion_reason: transition.completionReason ?? null,
    });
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

  async listEvents(workspaceId: string, executionId: string) {
    const { data, error } = await this.db.from("execution_events").select("*")
      .eq("workspace_id", workspaceId).eq("execution_id", executionId).order("sequence");
    if (error) throw new AppError("Falha ao carregar ledger", 500, "FLOW_LEDGER_QUERY_ERROR", error);
    return data ?? [];
  }
}
