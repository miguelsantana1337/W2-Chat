import { evaluateConditions, normalizeChoice } from "./conditions.js";
import { validateFlowGraph, type FlowGraphV1, type FlowNodeV1, type VariableDefinition } from "./graph-schema.js";
import { renderTemplate, type RuntimeVariableContext, type RuntimeVariableValue } from "./variables.js";

export interface FlowSimulationInput {
  graph: unknown;
  values?: Record<string, unknown>;
  inputs?: unknown[];
  startedAt?: string;
  variableDefinitions?: VariableDefinition[];
}

export interface FlowSimulationTrace {
  sequence: number;
  nodeId: string;
  nodeType: FlowNodeV1["type"];
  event: string;
  port?: string;
  output?: Record<string, unknown>;
}

export interface FlowSimulationResult {
  completed: boolean;
  boundary: "completed" | "waiting_input" | "waiting_time" | "external_boundary" | "failed";
  trace: FlowSimulationTrace[];
  state: {
    variables: Record<string, unknown>;
    tags: string[];
    virtualTime: string;
    remainingInputs: number;
  };
  errors: Array<{ code: string; message: string; nodeId?: string }>;
}

function variablesFromValues(values: Record<string, unknown>, startedAt: string): RuntimeVariableContext {
  const variables: RuntimeVariableContext = {
    system: { timestamp: { value: startedAt, type: "datetime" }, channel: { value: "simulator", type: "text" } },
    contact: {}, campaign: {}, execution: {}, event: {}, webhook: {},
  };
  for (const [path, value] of Object.entries(values)) {
    const [scope, key] = path.split(".");
    if (scope && key) variables[scope] ??= {}, variables[scope]![key] = { value };
  }
  return variables;
}

function plainVariables(variables: RuntimeVariableContext) {
  return Object.fromEntries(Object.entries(variables).flatMap(([scope, values]) =>
    Object.entries(values).map(([key, item]) => [`${scope}.${key}`, item.sensitive ? "[REDACTED]" : item.value]),
  ));
}

function answerMatches(type: string, value: unknown) {
  if (type === "image") return typeof value === "object" && value !== null && "mediaId" in value;
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "boolean") return typeof value === "boolean";
  if (typeof value !== "string") return false;
  if (type === "email") return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
  if (type === "phone") return /^\+[1-9]\d{7,14}$/.test(value);
  if (type === "url") { try { return ["http:", "https:"].includes(new URL(value).protocol); } catch { return false; } }
  if (type === "date") return /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (type === "datetime") return !Number.isNaN(Date.parse(value));
  return value.length > 0;
}

function edgeTarget(graph: FlowGraphV1, nodeId: string, port: string) {
  return graph.edges.find((edge) => edge.source === nodeId && edge.sourcePort === port)?.target;
}

export function simulateFlow(input: FlowSimulationInput): FlowSimulationResult {
  const validation = validateFlowGraph(input.graph, input.variableDefinitions ?? []);
  if (!validation.valid || !validation.graph) {
    return {
      completed: false, boundary: "failed", trace: [],
      state: { variables: {}, tags: [], virtualTime: input.startedAt ?? "2026-01-01T00:00:00.000Z", remainingInputs: input.inputs?.length ?? 0 },
      errors: validation.errors.map((error) => ({ code: error.code, message: error.message, nodeId: error.nodeId })),
    };
  }

  const graph = validation.graph;
  const start = input.startedAt ?? "2026-01-01T00:00:00.000Z";
  let now = new Date(start);
  if (Number.isNaN(now.getTime())) now = new Date("2026-01-01T00:00:00.000Z");
  const variables = variablesFromValues(input.values ?? {}, now.toISOString());
  const inputs = [...(input.inputs ?? [])];
  const tags = new Set<string>();
  const trace: FlowSimulationTrace[] = [];
  const errors: FlowSimulationResult["errors"] = [];
  let currentId = graph.entryNodeId;
  let boundary: FlowSimulationResult["boundary"] = "failed";

  const record = (node: FlowNodeV1, event: string, port?: string, output?: Record<string, unknown>) => {
    trace.push({ sequence: trace.length + 1, nodeId: node.id, nodeType: node.type, event, ...(port ? { port } : {}), ...(output ? { output } : {}) });
  };
  const setValue = (path: string, value: unknown) => {
    const [scope, key] = path.split(".");
    if (scope && key) variables[scope] ??= {}, variables[scope]![key] = { value } as RuntimeVariableValue;
  };

  for (let transitions = 0; transitions < graph.settings.maxInternalTransitionsPerRun; transitions += 1) {
    const node = graph.nodes.find((candidate) => candidate.id === currentId);
    if (!node) { errors.push({ code: "SIMULATOR_NODE_MISSING", message: "Nó atual não existe.", nodeId: currentId }); break; }
    let port = "next";
    try {
      if (node.type === "start") record(node, "started", port);
      else if (node.type === "message") {
        const rendered = renderTemplate({ template: node.config.text, variables, missing: node.config.onMissingVariable });
        record(node, "message", port, { text: rendered.text });
      } else if (node.type === "question") {
        const rendered = renderTemplate({ template: node.config.message, variables, missing: node.config.onMissingVariable });
        if (inputs.length === 0) { record(node, "waiting_input", undefined, { message: rendered.text }); boundary = "waiting_input"; break; }
        const answer = inputs.shift();
        if (!answerMatches(node.config.answerType, answer)) {
          record(node, "invalid_input", undefined, { message: node.config.invalidReply });
          errors.push({ code: "SIMULATOR_INPUT_INVALID", message: node.config.invalidReply, nodeId: node.id });
          boundary = "waiting_input"; break;
        }
        setValue(node.config.saveTo, answer);
        record(node, "answer", port, { saveTo: node.config.saveTo });
      } else if (node.type === "choice") {
        const rendered = renderTemplate({ template: node.config.message, variables, missing: "fail" });
        if (inputs.length === 0) { record(node, "waiting_input", undefined, { message: rendered.text }); boundary = "waiting_input"; break; }
        const answer = inputs.shift();
        const normalized = typeof answer === "string" ? normalizeChoice(answer, node.config.normalization) : "";
        port = node.config.options.find((option) => normalizeChoice(option.value, node.config.normalization) === normalized)?.id ?? "unmatched";
        record(node, port === "unmatched" ? "choice_unmatched" : "choice_matched", port);
      } else if (node.type === "condition") {
        const result = evaluateConditions({ ...node.config, variables });
        port = result.matched ? "true" : "false";
        record(node, "condition", port, { results: result.results });
      } else if (node.type === "action") {
        for (const operation of node.config.operations) {
          if (operation.type === "set_field") setValue(`contact.${operation.fieldKey}`, operation.value);
          if (operation.type === "unset_field") delete variables.contact?.[operation.fieldKey];
          if (operation.type === "add_tag") tags.add(operation.tagId);
          if (operation.type === "remove_tag") tags.delete(operation.tagId);
        }
        record(node, "actions", port, { count: node.config.operations.length });
      } else if (node.type === "delay") {
        now = node.config.mode === "relative"
          ? new Date(now.getTime() + node.config.seconds * 1_000)
          : new Date(node.config.at);
        variables.system!.timestamp = { value: now.toISOString(), type: "datetime" };
        record(node, "delay_skipped", port, { virtualTime: now.toISOString() });
      } else if (node.type === "end") {
        record(node, "completed", undefined, { reason: node.config.reason });
        boundary = "completed";
        break;
      } else {
        record(node, "external_boundary", undefined, { reason: `${node.type}_not_executed` });
        boundary = "external_boundary";
        break;
      }
      const next = edgeTarget(graph, node.id, port);
      if (!next) { errors.push({ code: "SIMULATOR_EDGE_MISSING", message: `Saída ${port} sem destino.`, nodeId: node.id }); break; }
      currentId = next;
    } catch (error) {
      errors.push({ code: "SIMULATOR_RUNTIME_ERROR", message: error instanceof Error ? error.message : "Falha na simulação.", nodeId: node.id });
      break;
    }
  }

  if (trace.length >= graph.settings.maxInternalTransitionsPerRun && boundary === "failed") {
    errors.push({ code: "SIMULATOR_TRANSITION_LIMIT", message: "Limite de transições atingido." });
  }
  return {
    completed: boundary === "completed", boundary, trace,
    state: { variables: plainVariables(variables), tags: [...tags].sort(), virtualTime: now.toISOString(), remainingInputs: inputs.length },
    errors,
  };
}
