import { AppError } from "../lib/app-error.js";
import { validateDomainFieldValue } from "../services/generic-domain.service.js";
import { validateFlowGraph, type FlowGraphV1, type Sprint7FlowNode, type SubflowVersionDefinition, type VariableDefinition } from "./graph-schema.js";
import { renderTemplate, type RuntimeVariableContext } from "./variables.js";
import { evaluateConditions, normalizeChoice } from "./conditions.js";

export type ExecutionStatus =
  | "pending"
  | "running"
  | "waiting_input"
  | "waiting_time"
  | "human_handoff"
  | "completed"
  | "failed"
  | "cancelled";

export interface FlowExecutionRecord {
  id: string;
  workspace_id: string;
  flow_version_id: string;
  contact_id: string;
  campaign_id: string | null;
  enrollment_id: string | null;
  channel_account_id: string;
  status: ExecutionStatus;
  current_node_id: string;
  state: Record<string, unknown>;
  is_test: boolean;
  lock_version: number;
  completed_at: string | null;
  failure_code: string | null;
}

export interface ExecutionBundle {
  execution: FlowExecutionRecord;
  graph: unknown;
  variables: RuntimeVariableContext;
  variableDefinitions?: VariableDefinition[];
  currentFlowId?: string;
  subflowVersions?: SubflowVersionDefinition[];
}

export interface ExecutionTransition {
  workspaceId: string;
  executionId: string;
  expectedLockVersion: number;
  idempotencyKey: string;
  eventType: string;
  nodeId: string;
  nextNodeId: string;
  nextStatus: ExecutionStatus;
  state: Record<string, unknown>;
  sourceEventId?: string;
  inputSummary?: Record<string, unknown>;
  outputSummary?: Record<string, unknown>;
  errorCode?: string;
  message?: {
    body: string;
    kind: "question" | "instructions" | "acknowledgement";
    logicalKey: string;
  };
  fieldWrite?: {
    key: string;
    value: unknown;
  };
  completionReason?: string;
  actions?: Array<
    | { type: "set_field"; fieldKey: string; value: unknown }
    | { type: "unset_field"; fieldKey: string }
    | { type: "add_tag"; tagId: string }
    | { type: "remove_tag"; tagId: string }
  >;
  wake?: { at: string; reason: string; dedupeKey: string };
  handoff?: { reason: string; queue: string };
  handoffResolution?: { actorUserId: string; commandId: string; resolution: "resumed" | "completed" };
  subflow?: { flowVersionId: string; initialState: Record<string, unknown> };
}

export interface StartExecutionInput {
  workspaceId: string;
  flowVersionId: string;
  contactId: string;
  channelAccountId: string;
  triggerId?: string;
  campaignId?: string;
  enrollmentId?: string;
  sourceEventId?: string;
  idempotencyKey: string;
  isTest?: boolean;
  initialState?: Record<string, unknown>;
}

export interface FlowRuntimeStore {
  start(input: StartExecutionInput): Promise<FlowExecutionRecord>;
  load(executionId: string): Promise<ExecutionBundle>;
  apply(transition: ExecutionTransition): Promise<{ execution: FlowExecutionRecord; applied: boolean }>;
  startSubflow?(transition: ExecutionTransition): Promise<{
    parent: FlowExecutionRecord;
    child: FlowExecutionRecord;
    applied: boolean;
  }>;
}

export interface RuntimeWebhookExecutor {
  execute(input: {
    config: Extract<Sprint7FlowNode, { type: "webhook" }>["config"];
    variables: RuntimeVariableContext;
    workspaceId: string;
    idempotencyKey: string;
  }): Promise<{ ok: boolean; status: number; output: Record<string, unknown>; bytes: number }>;
}

export interface RuntimeStepResult {
  execution: FlowExecutionRecord;
  boundary: "outbox" | "waiting_input" | "waiting_time" | "human_handoff" | "subflow" | "webhook" | "completed" | "none";
  applied: boolean;
}

function nextNodeId(graph: FlowGraphV1, nodeId: string, port = "next") {
  const edge = graph.edges.find((candidate) => candidate.source === nodeId && candidate.sourcePort === port);
  if (!edge) throw new AppError("Nó sem saída válida.", 500, "FLOW_RUNTIME_OUTPUT_MISSING", { nodeId });
  return edge.target;
}

function executionState(bundle: ExecutionBundle) {
  return structuredClone(bundle.execution.state ?? {});
}

export class FlowRuntime {
  constructor(
    private readonly store: FlowRuntimeStore,
    private readonly now: () => Date = () => new Date(),
    private readonly webhookExecutor?: RuntimeWebhookExecutor,
  ) {}

  async start(input: StartExecutionInput) {
    const execution = await this.store.start(input);
    return this.run(execution.id, `start:${input.idempotencyKey}`);
  }

  async run(executionId: string, operationKey = "run") : Promise<RuntimeStepResult> {
    let bundle = await this.store.load(executionId);
    const validation = validateFlowGraph(bundle.graph, bundle.variableDefinitions, {
      currentFlowId: bundle.currentFlowId,
      subflowVersions: bundle.subflowVersions,
    });
    if (!validation.valid || !validation.graph) {
      throw new AppError("Versão publicada inválida no runtime.", 500, "FLOW_PUBLISHED_GRAPH_INVALID", {
        errors: validation.errors.map(({ code, nodeId, edgeId }) => ({ code, nodeId, edgeId })),
      });
    }
    const graph = validation.graph;
    const max = graph.settings.maxInternalTransitionsPerRun;
    for (let index = 0; index < max; index += 1) {
      const execution = bundle.execution;
      if (["completed", "failed", "cancelled"].includes(execution.status)) {
        return { execution, boundary: execution.status === "completed" ? "completed" : "none", applied: false };
      }
      if (["waiting_input", "waiting_time", "human_handoff"].includes(execution.status)) {
        return { execution, boundary: execution.status === "waiting_input" ? "waiting_input" : "none", applied: false };
      }
      const node = graph.nodes.find((candidate) => candidate.id === execution.current_node_id);
      if (!node) throw new AppError("Nó atual não existe na versão.", 500, "FLOW_CURRENT_NODE_MISSING");
      const base = {
        workspaceId: execution.workspace_id,
        executionId: execution.id,
        expectedLockVersion: execution.lock_version,
        nodeId: node.id,
        state: executionState(bundle),
      };
      if (node.type === "start") {
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:enter`,
          eventType: "node_completed",
          nextNodeId: nextNodeId(graph, node.id),
          nextStatus: "running",
          outputSummary: { port: "next" },
        });
        bundle = await this.store.load(result.execution.id);
        continue;
      }
      if (node.type === "message") {
        const rendered = renderTemplate({
          template: node.config.text,
          variables: bundle.variables,
          missing: node.config.onMissingVariable,
        });
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:message`,
          eventType: "message_queued",
          nextNodeId: nextNodeId(graph, node.id),
          nextStatus: "running",
          outputSummary: rendered.diagnostics,
          message: {
            body: rendered.text,
            kind: "instructions",
            logicalKey: `flow:${execution.id}:${node.id}:message`,
          },
        });
        return { execution: result.execution, boundary: "outbox", applied: result.applied };
      }
      if (node.type === "question") {
        const rendered = renderTemplate({
          template: node.config.message,
          variables: bundle.variables,
          missing: node.config.onMissingVariable,
        });
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:prompt`,
          eventType: "question_prompted",
          nextNodeId: node.id,
          nextStatus: "waiting_input",
          outputSummary: rendered.diagnostics,
          message: {
            body: rendered.text,
            kind: "question",
            logicalKey: `flow:${execution.id}:${node.id}:prompt`,
          },
        });
        return { execution: result.execution, boundary: "waiting_input", applied: result.applied };
      }
      if (node.type === "choice") {
        const rendered = renderTemplate({ template: node.config.message, variables: bundle.variables, missing: "fail" });
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:choice_prompt`,
          eventType: "choice_prompted",
          nextNodeId: node.id,
          nextStatus: "waiting_input",
          outputSummary: { ...rendered.diagnostics, options: node.config.options.map((option) => option.id) },
          message: { body: rendered.text, kind: "question", logicalKey: `flow:${execution.id}:${node.id}:prompt` },
        });
        return { execution: result.execution, boundary: "waiting_input", applied: result.applied };
      }
      if (node.type === "condition") {
        const evaluation = evaluateConditions({
          mode: node.config.mode,
          rules: node.config.rules,
          variables: bundle.variables,
          normalization: node.config.normalization,
        });
        const port = evaluation.matched ? "true" : "false";
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:condition`,
          eventType: "condition_evaluated",
          nextNodeId: nextNodeId(graph, node.id, port),
          nextStatus: "running",
          outputSummary: { port, results: evaluation.results },
        });
        bundle = await this.store.load(result.execution.id);
        continue;
      }
      if (node.type === "action") {
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:actions`,
          eventType: "actions_applied",
          nextNodeId: nextNodeId(graph, node.id),
          nextStatus: "running",
          outputSummary: { operations: node.config.operations.map((operation) => operation.type) },
          actions: node.config.operations,
        });
        bundle = await this.store.load(result.execution.id);
        continue;
      }
      if (node.type === "delay") {
        const wake = node.config.mode === "relative"
          ? new Date(this.now().getTime() + node.config.seconds * 1_000)
          : new Date(node.config.at);
        if (Number.isNaN(wake.getTime())) throw new AppError("Data de espera inválida.", 422, "FLOW_DELAY_INVALID");
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:delay`,
          eventType: "delay_scheduled",
          nextNodeId: nextNodeId(graph, node.id),
          nextStatus: "waiting_time",
          outputSummary: { wakeAt: wake.toISOString(), timezone: node.config.mode === "absolute" ? node.config.timezone : "duration" },
          wake: { at: wake.toISOString(), reason: "delay", dedupeKey: `wake:${execution.id}:${node.id}` },
        });
        return { execution: result.execution, boundary: "waiting_time", applied: result.applied };
      }
      if (node.type === "human_handoff") {
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:handoff`,
          eventType: "human_handoff_requested",
          nextNodeId: nextNodeId(graph, node.id),
          nextStatus: "human_handoff",
          outputSummary: { reason: node.config.reason, queue: node.config.queue },
          handoff: { reason: node.config.reason, queue: node.config.queue },
        });
        return { execution: result.execution, boundary: "human_handoff", applied: result.applied };
      }
      if (node.type === "subflow") {
        if (!this.store.startSubflow) throw new AppError("Store não suporta subfluxo.", 500, "SUBFLOW_STORE_UNAVAILABLE");
        const mapped = Object.fromEntries(Object.entries(node.config.inputMapping).map(([key, path]) => {
          const [scope, variableKey] = path.split(".");
          return [key, scope && variableKey ? bundle.variables[scope]?.[variableKey]?.value : undefined];
        }));
        const result = await this.store.startSubflow({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:subflow`,
          eventType: "subflow_started",
          nextNodeId: nextNodeId(graph, node.id),
          nextStatus: "running",
          outputSummary: { flowVersionId: node.config.flowVersionId },
          subflow: { flowVersionId: node.config.flowVersionId, initialState: { execution: mapped } },
        });
        if (result.applied) await this.run(result.child.id, `parent:${execution.id}:${node.id}`);
        return { execution: result.parent, boundary: "subflow", applied: result.applied };
      }
      if (node.type === "webhook") {
        if (!this.webhookExecutor) throw new AppError("Executor de webhook indisponível.", 500, "WEBHOOK_EXECUTOR_UNAVAILABLE");
        const effectKey = `${execution.id}:${node.id}:webhook`;
        let effect: Awaited<ReturnType<RuntimeWebhookExecutor["execute"]>> | undefined;
        let failureCode: string | undefined;
        for (let attempt = 1; attempt <= node.config.maxAttempts; attempt += 1) {
          try {
            effect = await this.webhookExecutor.execute({
              config: node.config,
              variables: bundle.variables,
              workspaceId: execution.workspace_id,
              idempotencyKey: effectKey,
            });
            if (!effect.ok && (effect.status === 408 || effect.status === 429 || effect.status >= 500)
              && attempt < node.config.maxAttempts) {
              failureCode = effect.status === 429 ? "WEBHOOK_RATE_LIMIT" : "WEBHOOK_TRANSIENT_RESPONSE";
              continue;
            }
            break;
          } catch (error) {
            failureCode = error instanceof AppError ? error.code : "WEBHOOK_NETWORK_ERROR";
            if (attempt === node.config.maxAttempts || failureCode.startsWith("WEBHOOK_URL_")) break;
          }
        }
        if (effect && !effect.ok && !failureCode) failureCode = `WEBHOOK_HTTP_${effect.status}`;
        const port = effect?.ok ? "success" : "failure";
        const state = executionState(bundle);
        if (effect) {
          const executionValues = { ...((state.execution as Record<string, unknown> | undefined) ?? {}) };
          const webhookValues = { ...((state.webhook as Record<string, unknown> | undefined) ?? {}) };
          for (const [path, value] of Object.entries(effect.output)) {
            const [scope, key] = path.split(".");
            if (scope === "execution" && key) executionValues[key] = value;
            if (scope === "webhook" && key) webhookValues[key] = value;
          }
          state.execution = executionValues;
          state.webhook = webhookValues;
        }
        const result = await this.store.apply({
          ...base,
          state,
          idempotencyKey: `${operationKey}:${node.id}:webhook_result`,
          eventType: effect?.ok ? "webhook_succeeded" : "webhook_failed",
          nextNodeId: nextNodeId(graph, node.id, port),
          nextStatus: "running",
          outputSummary: { port, status: effect?.status ?? null, bytes: effect?.bytes ?? 0, mappedKeys: Object.keys(effect?.output ?? {}) },
          errorCode: failureCode,
        });
        bundle = await this.store.load(result.execution.id);
        continue;
      }
      if (node.type === "end") {
        const result = await this.store.apply({
          ...base,
          idempotencyKey: `${operationKey}:${node.id}:end`,
          eventType: "execution_completed",
          nextNodeId: node.id,
          nextStatus: "completed",
          completionReason: node.config.reason,
          outputSummary: { reason: node.config.reason },
        });
        return { execution: result.execution, boundary: "completed", applied: result.applied };
      }
    }
    throw new AppError("Limite de transições internas excedido.", 409, "FLOW_TRANSITION_LIMIT");
  }

  async acceptInput(input: {
    executionId: string;
    sourceEventId: string;
    value: unknown;
  }): Promise<RuntimeStepResult> {
    const bundle = await this.store.load(input.executionId);
    const validation = validateFlowGraph(bundle.graph, bundle.variableDefinitions, {
      currentFlowId: bundle.currentFlowId,
      subflowVersions: bundle.subflowVersions,
    });
    if (!validation.valid || !validation.graph) {
      throw new AppError("Versão publicada inválida no runtime.", 500, "FLOW_PUBLISHED_GRAPH_INVALID");
    }
    const { execution } = bundle;
    if (execution.status !== "waiting_input") {
      throw new AppError("Execução não aguarda resposta.", 409, "FLOW_NOT_WAITING_INPUT");
    }
    const node = validation.graph.nodes.find((candidate) => candidate.id === execution.current_node_id);
    if (!node || (node.type !== "question" && node.type !== "choice")) {
      throw new AppError("Estado de pergunta inconsistente.", 500, "FLOW_QUESTION_STATE_INVALID");
    }
    if (node.type === "choice") {
      const postbackId = typeof input.value === "object" && input.value !== null
        && (input.value as { type?: unknown }).type === "postback"
        ? (input.value as { optionId?: unknown }).optionId : undefined;
      const text = typeof input.value === "string" ? input.value : "";
      const normalized = normalizeChoice(text, node.config.normalization);
      const option = typeof postbackId === "string"
        ? node.config.options.find((candidate) => candidate.id === postbackId)
        : node.config.options.find((candidate) => [candidate.value, candidate.label]
          .some((value) => normalizeChoice(value, node.config.normalization) === normalized));
      const port = option?.id ?? "unmatched";
      const rendered = option ? null : renderTemplate({
        template: node.config.invalidReply, variables: bundle.variables, missing: "empty",
      });
      const result = await this.store.apply({
        workspaceId: execution.workspace_id,
        executionId: execution.id,
        expectedLockVersion: execution.lock_version,
        nodeId: node.id,
        state: executionState(bundle),
        sourceEventId: input.sourceEventId,
        idempotencyKey: `${execution.id}:${input.sourceEventId}:${node.id}:choice`,
        eventType: option ? "choice_matched" : "choice_unmatched",
        nextNodeId: nextNodeId(validation.graph, node.id, port),
        nextStatus: "running",
        inputSummary: { type: typeof input.value },
        outputSummary: { port, optionId: option?.id ?? null },
        ...(rendered ? { message: {
          body: rendered.text,
          kind: "question" as const,
          logicalKey: `flow:${execution.id}:${node.id}:unmatched:${input.sourceEventId}`,
        } } : {}),
      });
      if (rendered) return { execution: result.execution, boundary: "outbox", applied: result.applied };
      return this.run(execution.id, `event:${input.sourceEventId}`);
    }
    const valid = node.config.answerType === "image"
      ? typeof input.value === "object" && input.value !== null
        && (input.value as { type?: unknown }).type === "image"
        && typeof (input.value as { mediaId?: unknown }).mediaId === "string"
      : validateDomainFieldValue(node.config.answerType, input.value);
    const base = {
      workspaceId: execution.workspace_id,
      executionId: execution.id,
      expectedLockVersion: execution.lock_version,
      nodeId: node.id,
      state: executionState(bundle),
      sourceEventId: input.sourceEventId,
    };
    if (!valid) {
      const rendered = renderTemplate({ template: node.config.invalidReply, variables: bundle.variables, missing: "empty" });
      const result = await this.store.apply({
        ...base,
        idempotencyKey: `${execution.id}:${input.sourceEventId}:${node.id}:input_invalid`,
        eventType: "input_rejected",
        nextNodeId: node.id,
        nextStatus: "waiting_input",
        inputSummary: { type: typeof input.value, valid: false },
        errorCode: "FLOW_INPUT_INVALID",
        message: {
          body: rendered.text,
          kind: "question",
          logicalKey: `flow:${execution.id}:${node.id}:invalid:${input.sourceEventId}`,
        },
      });
      return { execution: result.execution, boundary: "waiting_input", applied: result.applied };
    }

    const [scope, key] = node.config.saveTo.split(".") as ["contact" | "execution", string];
    const state = executionState(bundle);
    if (scope === "execution") {
      state.execution = { ...((state.execution as Record<string, unknown> | undefined) ?? {}), [key]: input.value };
    }
    const result = await this.store.apply({
      ...base,
      state,
      idempotencyKey: `${execution.id}:${input.sourceEventId}:${node.id}:input_valid`,
      eventType: "input_accepted",
      nextNodeId: nextNodeId(validation.graph, node.id),
      nextStatus: "running",
      inputSummary: { type: node.config.answerType, valid: true },
      outputSummary: { target: node.config.saveTo },
      ...(scope === "contact" ? { fieldWrite: { key, value: input.value } } : {}),
    });
    if (!result.applied) return { execution: result.execution, boundary: "none", applied: false };
    return this.run(execution.id, `event:${input.sourceEventId}`);
  }

  async wake(executionId: string, jobId: string) {
    const bundle = await this.store.load(executionId);
    const execution = bundle.execution;
    if (execution.status !== "waiting_time") return { execution, boundary: "none" as const, applied: false };
    const result = await this.store.apply({
      workspaceId: execution.workspace_id,
      executionId: execution.id,
      expectedLockVersion: execution.lock_version,
      idempotencyKey: `${execution.id}:${jobId}:wake`,
      eventType: "delay_woken",
      nodeId: execution.current_node_id,
      nextNodeId: execution.current_node_id,
      nextStatus: "running",
      state: executionState(bundle),
      outputSummary: { jobId },
    });
    if (!result.applied) return { execution: result.execution, boundary: "none" as const, applied: false };
    return this.run(execution.id, `wake:${jobId}`);
  }

  async resumeHandoff(executionId: string, actorUserId: string, commandId: string) {
    const bundle = await this.store.load(executionId);
    const execution = bundle.execution;
    if (execution.status !== "human_handoff") {
      throw new AppError("Execução não está em handoff.", 409, "FLOW_NOT_IN_HANDOFF");
    }
    const result = await this.store.apply({
      workspaceId: execution.workspace_id,
      executionId: execution.id,
      expectedLockVersion: execution.lock_version,
      idempotencyKey: `${execution.id}:${commandId}:handoff_resume`,
      eventType: "human_handoff_resumed",
      nodeId: execution.current_node_id,
      nextNodeId: execution.current_node_id,
      nextStatus: "running",
      state: executionState(bundle),
      inputSummary: { actorUserId },
      handoffResolution: { actorUserId, commandId, resolution: "resumed" },
    });
    return this.run(result.execution.id, `handoff:${commandId}`);
  }

  async cancel(executionId: string, actorUserId: string, commandId: string) {
    const bundle = await this.store.load(executionId);
    const execution = bundle.execution;
    if (["completed", "failed", "cancelled"].includes(execution.status)) return execution;
    const result = await this.store.apply({
      workspaceId: execution.workspace_id,
      executionId: execution.id,
      expectedLockVersion: execution.lock_version,
      idempotencyKey: `${execution.id}:${commandId}:cancel`,
      eventType: "execution_cancelled",
      nodeId: execution.current_node_id,
      nextNodeId: execution.current_node_id,
      nextStatus: "cancelled",
      state: executionState(bundle),
      inputSummary: { actorUserId },
      completionReason: "cancelled_by_user",
    });
    return result.execution;
  }
}

export function isSprint7Node(node: Sprint7FlowNode): node is Sprint7FlowNode {
  return ["start", "message", "question", "end"].includes(node.type);
}
