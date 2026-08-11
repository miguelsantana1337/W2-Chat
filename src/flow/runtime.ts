import { AppError } from "../lib/app-error.js";
import { validateDomainFieldValue } from "../services/generic-domain.service.js";
import { validateFlowGraph, type FlowGraphV1, type Sprint7FlowNode, type VariableDefinition } from "./graph-schema.js";
import { renderTemplate, type RuntimeVariableContext } from "./variables.js";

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
}

export interface RuntimeStepResult {
  execution: FlowExecutionRecord;
  boundary: "outbox" | "waiting_input" | "completed" | "none";
  applied: boolean;
}

function nextNodeId(graph: FlowGraphV1, nodeId: string) {
  const edge = graph.edges.find((candidate) => candidate.source === nodeId && candidate.sourcePort === "next");
  if (!edge) throw new AppError("Nó sem saída válida.", 500, "FLOW_RUNTIME_OUTPUT_MISSING", { nodeId });
  return edge.target;
}

function executionState(bundle: ExecutionBundle) {
  return structuredClone(bundle.execution.state ?? {});
}

export class FlowRuntime {
  constructor(private readonly store: FlowRuntimeStore) {}

  async start(input: StartExecutionInput) {
    const execution = await this.store.start(input);
    return this.run(execution.id, `start:${input.idempotencyKey}`);
  }

  async run(executionId: string, operationKey = "run") : Promise<RuntimeStepResult> {
    let bundle = await this.store.load(executionId);
    const validation = validateFlowGraph(bundle.graph, bundle.variableDefinitions);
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
    const validation = validateFlowGraph(bundle.graph, bundle.variableDefinitions);
    if (!validation.valid || !validation.graph) {
      throw new AppError("Versão publicada inválida no runtime.", 500, "FLOW_PUBLISHED_GRAPH_INVALID");
    }
    const { execution } = bundle;
    if (execution.status !== "waiting_input") {
      throw new AppError("Execução não aguarda resposta.", 409, "FLOW_NOT_WAITING_INPUT");
    }
    const node = validation.graph.nodes.find((candidate) => candidate.id === execution.current_node_id);
    if (!node || node.type !== "question") {
      throw new AppError("Estado de pergunta inconsistente.", 500, "FLOW_QUESTION_STATE_INVALID");
    }
    const valid = validateDomainFieldValue(node.config.answerType, input.value);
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
}

export function isSprint7Node(node: Sprint7FlowNode): node is Sprint7FlowNode {
  return ["start", "message", "question", "end"].includes(node.type);
}
