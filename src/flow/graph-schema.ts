import { z } from "zod";

const nodeId = z.string().regex(/^[A-Za-z][A-Za-z0-9_-]{0,79}$/);
const position = z.object({ x: z.number().finite(), y: z.number().finite() }).strict();
const baseNode = {
  id: nodeId,
  name: z.string().trim().min(1).max(100),
  position,
};

export const startNodeSchema = z.object({
  ...baseNode,
  type: z.literal("start"),
  config: z.object({}).strict(),
}).strict();

export const messageNodeSchema = z.object({
  ...baseNode,
  type: z.literal("message"),
  config: z.object({
    text: z.string().min(1).max(2_000),
    onMissingVariable: z.enum(["fail", "empty"]).default("fail"),
  }).strict(),
}).strict();

export const questionNodeSchema = z.object({
  ...baseNode,
  type: z.literal("question"),
  config: z.object({
    message: z.string().min(1).max(2_000),
    answerType: z.enum(["text", "number", "boolean", "date", "datetime", "phone", "email", "url", "image"]),
    saveTo: z.string().regex(/^(contact|execution)\.[a-z][a-z0-9_]{1,63}$/),
    invalidReply: z.string().min(1).max(2_000),
    onMissingVariable: z.enum(["fail", "empty"]).default("fail"),
  }).strict(),
}).strict();

const choiceOptionSchema = z.object({
  id: nodeId,
  label: z.string().trim().min(1).max(80),
  value: z.string().trim().min(1).max(160),
}).strict();
export const choiceNodeSchema = z.object({
  ...baseNode,
  type: z.literal("choice"),
  config: z.object({
    message: z.string().min(1).max(2_000),
    options: z.array(choiceOptionSchema).min(2).max(20),
    invalidReply: z.string().min(1).max(2_000),
    normalization: z.object({ caseInsensitive: z.boolean(), accentInsensitive: z.boolean() }).strict(),
  }).strict(),
}).strict();

const conditionRuleSchema = z.object({
  id: nodeId,
  left: z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/),
  operator: z.enum([
    "equals", "not_equals", "contains", "not_contains", "starts_with", "ends_with",
    "greater_than", "less_than", "between", "exists", "not_exists", "before", "after",
    "has_tag", "not_has_tag",
  ]),
  value: z.unknown().optional(),
  secondValue: z.unknown().optional(),
}).strict();
export const conditionNodeSchema = z.object({
  ...baseNode,
  type: z.literal("condition"),
  config: z.object({
    mode: z.enum(["all", "any"]),
    rules: z.array(conditionRuleSchema).min(1).max(20),
    normalization: z.object({ caseInsensitive: z.boolean(), accentInsensitive: z.boolean() }).strict(),
  }).strict(),
}).strict();

const actionOperationSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("set_field"), fieldKey: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/), value: z.unknown() }).strict(),
  z.object({ type: z.literal("unset_field"), fieldKey: z.string().regex(/^[a-z][a-z0-9_]{1,63}$/) }).strict(),
  z.object({ type: z.literal("add_tag"), tagId: z.uuid() }).strict(),
  z.object({ type: z.literal("remove_tag"), tagId: z.uuid() }).strict(),
]);
export const actionNodeSchema = z.object({
  ...baseNode,
  type: z.literal("action"),
  config: z.object({ operations: z.array(actionOperationSchema).min(1).max(20) }).strict(),
}).strict();

const relativeDelaySchema = z.object({ mode: z.literal("relative"), seconds: z.number().int().min(1).max(31_536_000) }).strict();
const absoluteDelaySchema = z.object({
  mode: z.literal("absolute"), at: z.iso.datetime({ offset: true }), timezone: z.string().min(1).max(80),
}).strict();
export const delayNodeSchema = z.object({
  ...baseNode,
  type: z.literal("delay"),
  config: z.discriminatedUnion("mode", [relativeDelaySchema, absoluteDelaySchema]),
}).strict();

export const subflowNodeSchema = z.object({
  ...baseNode,
  type: z.literal("subflow"),
  config: z.object({
    flowVersionId: z.uuid(),
    inputMapping: z.record(z.string().regex(/^[a-z][a-z0-9_]{1,63}$/), z.string().regex(/^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$/)).default({}),
  }).strict(),
}).strict();

export const handoffNodeSchema = z.object({
  ...baseNode,
  type: z.literal("human_handoff"),
  config: z.object({
    reason: z.string().trim().min(1).max(300),
    queue: z.string().trim().min(1).max(80).default("default"),
  }).strict(),
}).strict();

const webhookMappingSchema = z.object({
  jsonPath: z.string().regex(/^\$\.[A-Za-z0-9_.]{1,200}$/),
  saveTo: z.string().regex(/^(execution|webhook)\.[a-z][a-z0-9_]{1,63}$/),
  type: z.enum(["text", "number", "boolean", "date", "datetime", "url"]),
}).strict();
export const webhookNodeSchema = z.object({
  ...baseNode,
  type: z.literal("webhook"),
  config: z.object({
    url: z.url().refine((value) => value.startsWith("https://"), "Somente HTTPS é permitido"),
    method: z.enum(["GET", "POST", "PUT", "PATCH"]),
    credentialId: z.uuid().optional(),
    headers: z.record(z.string().regex(/^[A-Za-z0-9-]{1,80}$/), z.string().max(500)).default({}),
    bodyTemplate: z.record(z.string(), z.unknown()).optional(),
    timeoutMs: z.number().int().min(100).max(10_000).default(5_000),
    maxResponseBytes: z.number().int().min(1_024).max(1_048_576).default(262_144),
    maxAttempts: z.number().int().min(1).max(5).default(3),
    mappings: z.array(webhookMappingSchema).max(30).default([]),
  }).strict(),
}).strict();

export const endNodeSchema = z.object({
  ...baseNode,
  type: z.literal("end"),
  config: z.object({
    reason: z.string().trim().min(1).max(160).default("flow_completed"),
  }).strict(),
}).strict();

export const flowNodeV1Schema = z.discriminatedUnion("type", [
  startNodeSchema,
  messageNodeSchema,
  questionNodeSchema,
  choiceNodeSchema,
  conditionNodeSchema,
  actionNodeSchema,
  delayNodeSchema,
  webhookNodeSchema,
  subflowNodeSchema,
  handoffNodeSchema,
  endNodeSchema,
]);
export const sprint7NodeSchema = flowNodeV1Schema;

export const edgeSchema = z.object({
  id: nodeId,
  source: nodeId,
  sourcePort: nodeId,
  target: nodeId,
  targetPort: z.string().max(80).optional(),
}).strict();

export const flowGraphV1Schema = z.object({
  schemaVersion: z.literal(1),
  entryNodeId: nodeId,
  nodes: z.array(z.unknown()).min(1).max(500),
  edges: z.array(edgeSchema).max(1_000),
  settings: z.object({
    maxInternalTransitionsPerRun: z.number().int().min(1).max(100).default(50),
    onUnhandledMessage: z.enum(["keep_waiting", "fail"]).default("keep_waiting"),
  }).strict(),
}).strict();

export type FlowNodeV1 = z.infer<typeof flowNodeV1Schema>;
export type Sprint7FlowNode = FlowNodeV1;
export type FlowEdgeV1 = z.infer<typeof edgeSchema>;
export type FlowGraphV1 = Omit<z.infer<typeof flowGraphV1Schema>, "nodes"> & {
  nodes: FlowNodeV1[];
};

export interface GraphValidationIssue {
  severity: "error" | "warning";
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
  path?: string;
}

export interface VariableDefinition {
  path: string;
  type: "text" | "number" | "boolean" | "date" | "datetime" | "phone" | "email" | "url";
  sensitive?: boolean;
}

export interface GraphValidationResult {
  valid: boolean;
  graph?: FlowGraphV1;
  errors: GraphValidationIssue[];
  warnings: GraphValidationIssue[];
}

export interface SubflowVersionDefinition {
  id: string;
  flowId: string;
  graph: unknown;
}

export interface GraphValidationContext {
  currentFlowId?: string;
  subflowVersions?: SubflowVersionDefinition[];
  maxSubflowDepth?: number;
}

const tokenPattern = /\{\{\s*([a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)\s*\}\}/gi;

export function extractVariablePaths(template: string) {
  return [...template.matchAll(tokenPattern)].map((match) => match[1]!.toLowerCase());
}

const builtInVariables: VariableDefinition[] = [
  { path: "system.timestamp", type: "datetime" },
  { path: "system.workspace_id", type: "text" },
  { path: "system.execution_id", type: "text" },
  { path: "system.channel", type: "text" },
  { path: "campaign.id", type: "text" },
  { path: "campaign.enrollment_id", type: "text" },
  { path: "event.text", type: "text" },
  { path: "event.type", type: "text" },
];

export function validateFlowGraph(
  input: unknown,
  variableDefinitions: VariableDefinition[] = [],
  context: GraphValidationContext = {},
): GraphValidationResult {
  const errors: GraphValidationIssue[] = [];
  const warnings: GraphValidationIssue[] = [];
  const root = flowGraphV1Schema.safeParse(input);
  if (!root.success) {
    for (const issue of root.error.issues) {
      errors.push({
        severity: "error",
        code: "GRAPH_SCHEMA_INVALID",
        message: issue.message,
        path: issue.path.join("."),
      });
    }
    return { valid: false, errors, warnings };
  }

  const nodes: Sprint7FlowNode[] = [];
  for (const [index, rawNode] of root.data.nodes.entries()) {
    const parsed = sprint7NodeSchema.safeParse(rawNode);
    if (!parsed.success) {
      const candidateId = typeof rawNode === "object" && rawNode !== null && "id" in rawNode
        ? String((rawNode as { id?: unknown }).id ?? "") || undefined
        : undefined;
      for (const issue of parsed.error.issues) {
        errors.push({
          severity: "error",
          code: issue.path[0] === "type" ? "NODE_TYPE_UNKNOWN" : "NODE_CONFIG_INVALID",
          message: issue.message,
          nodeId: candidateId,
          path: `nodes.${index}.${issue.path.join(".")}`,
        });
      }
      continue;
    }
    nodes.push(parsed.data);
  }

  const nodeIds = new Set<string>();
  for (const node of nodes) {
    if (nodeIds.has(node.id)) {
      errors.push({ severity: "error", code: "NODE_ID_DUPLICATE", message: "ID de nó duplicado.", nodeId: node.id });
    }
    nodeIds.add(node.id);
  }
  const edgeIds = new Set<string>();
  for (const edge of root.data.edges) {
    if (edgeIds.has(edge.id)) {
      errors.push({ severity: "error", code: "EDGE_ID_DUPLICATE", message: "ID de aresta duplicado.", edgeId: edge.id });
    }
    edgeIds.add(edge.id);
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) {
      errors.push({ severity: "error", code: "EDGE_ENDPOINT_INVALID", message: "Aresta aponta para nó inexistente.", edgeId: edge.id });
    }
  }

  const entry = nodes.find((node) => node.id === root.data.entryNodeId);
  if (!entry) {
    errors.push({ severity: "error", code: "ENTRY_NODE_MISSING", message: "Nó de entrada não existe.", nodeId: root.data.entryNodeId });
  } else if (entry.type !== "start") {
    errors.push({ severity: "error", code: "ENTRY_NODE_INVALID", message: "A entrada deve ser um nó start.", nodeId: entry.id });
  }
  const starts = nodes.filter((node) => node.type === "start");
  if (starts.length !== 1) {
    errors.push({ severity: "error", code: "START_NODE_COUNT_INVALID", message: "O grafo deve possuir exatamente um nó start." });
  }

  const outgoing = new Map<string, FlowEdgeV1[]>();
  for (const edge of root.data.edges) {
    outgoing.set(edge.source, [...(outgoing.get(edge.source) ?? []), edge]);
  }
  for (const node of nodes) {
    const nodeEdges = outgoing.get(node.id) ?? [];
    const ports = nodeEdges.map((edge) => edge.sourcePort);
    const expectedPorts = node.type === "end" ? []
      : node.type === "choice" ? [...node.config.options.map((option) => option.id), "unmatched"]
      : node.type === "condition" ? ["true", "false"]
      : node.type === "webhook" ? ["success", "failure"]
      : ["next"];
    if (node.type === "end" && nodeEdges.length > 0) {
      errors.push({ severity: "error", code: "END_HAS_OUTPUT", message: "Nó end não aceita saída.", nodeId: node.id });
    } else if (expectedPorts.some((port) => ports.filter((candidate) => candidate === port).length !== 1)
      || ports.some((port) => !expectedPorts.includes(port))) {
      errors.push({ severity: "error", code: "NODE_OUTPUT_INVALID", message: `Portas exigidas: ${expectedPorts.join(", ") || "nenhuma"}.`, nodeId: node.id });
    }
  }

  const reachable = new Set<string>();
  const queue = entry ? [entry.id] : [];
  while (queue.length > 0) {
    const current = queue.shift()!;
    if (reachable.has(current)) continue;
    reachable.add(current);
    for (const edge of outgoing.get(current) ?? []) queue.push(edge.target);
  }
  for (const node of nodes) {
    if (!reachable.has(node.id)) {
      errors.push({ severity: "error", code: "NODE_UNREACHABLE", message: "Nó não é alcançável a partir da entrada.", nodeId: node.id });
    }
  }

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const visit = (nodeIdValue: string): boolean => {
    if (visiting.has(nodeIdValue)) return true;
    if (visited.has(nodeIdValue)) return false;
    visiting.add(nodeIdValue);
    const cycle = (outgoing.get(nodeIdValue) ?? []).some((edge) => visit(edge.target));
    visiting.delete(nodeIdValue);
    visited.add(nodeIdValue);
    return cycle;
  };
  if (entry && visit(entry.id)) {
    errors.push({ severity: "error", code: "FLOW_CYCLE_UNSUPPORTED", message: "Ciclos não são suportados na V1." });
  }

  const variables = new Map([...builtInVariables, ...variableDefinitions].map((item) => [item.path, item]));
  for (const node of nodes) {
    const templates = node.type === "message" ? [node.config.text]
      : node.type === "question" || node.type === "choice"
        ? [node.config.message, node.config.invalidReply] : [];
    for (const template of templates) {
      for (const path of extractVariablePaths(template)) {
        if (!variables.has(path) && !path.startsWith("execution.")) {
          errors.push({ severity: "error", code: "VARIABLE_UNKNOWN", message: `Variável ${path} não existe.`, nodeId: node.id });
        }
      }
    }
    if (node.type === "question" && node.config.saveTo.startsWith("contact.")) {
      const definition = variables.get(node.config.saveTo);
      if (!definition) {
        errors.push({ severity: "error", code: "QUESTION_TARGET_UNKNOWN", message: "Campo de destino não existe.", nodeId: node.id });
      } else if (node.config.answerType === "image" || definition.type !== node.config.answerType) {
        errors.push({ severity: "error", code: "QUESTION_TARGET_TYPE_MISMATCH", message: "Tipo da pergunta difere do campo de destino.", nodeId: node.id });
      }
    }
    if (node.type === "choice") {
      const normalized = node.config.options.map((option) => option.value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("pt-BR"));
      if (new Set(normalized).size !== normalized.length) {
        errors.push({ severity: "error", code: "CHOICE_VALUE_DUPLICATE", message: "Opções se tornam ambíguas após normalização.", nodeId: node.id });
      }
    }
    if (node.type === "condition") {
      for (const rule of node.config.rules) {
        if (!variables.has(rule.left) && !rule.left.startsWith("execution.") && !rule.left.startsWith("webhook.")) {
          errors.push({ severity: "error", code: "VARIABLE_UNKNOWN", message: `Variável ${rule.left} não existe.`, nodeId: node.id });
        }
      }
    }
    if (node.type === "action") {
      for (const operation of node.config.operations) {
        if ((operation.type === "set_field" || operation.type === "unset_field")
          && !variables.has(`contact.${operation.fieldKey}`)) {
          errors.push({ severity: "error", code: "ACTION_FIELD_UNKNOWN", message: `Campo ${operation.fieldKey} não existe.`, nodeId: node.id });
        }
      }
    }
  }

  const subflowCatalog = new Map((context.subflowVersions ?? []).map((version) => [version.id, version]));
  const inspectSubflows = (candidateNodes: FlowNodeV1[], flowStack: string[], depth: number): boolean => {
    if (depth > (context.maxSubflowDepth ?? 8)) return false;
    for (const node of candidateNodes) {
      if (node.type !== "subflow") continue;
      const version = subflowCatalog.get(node.config.flowVersionId);
      if (!version) {
        errors.push({ severity: "error", code: "SUBFLOW_VERSION_MISSING", message: "Versão do subfluxo não existe.", nodeId: node.id });
        continue;
      }
      if (flowStack.includes(version.flowId)) {
        errors.push({ severity: "error", code: "SUBFLOW_RECURSION", message: "Recursão direta ou indireta de subfluxo.", nodeId: node.id });
        continue;
      }
      const parsed = flowGraphV1Schema.safeParse(version.graph);
      if (!parsed.success) {
        errors.push({ severity: "error", code: "SUBFLOW_GRAPH_INVALID", message: "Snapshot do subfluxo é inválido.", nodeId: node.id });
        continue;
      }
      const childNodes = parsed.data.nodes.flatMap((child) => {
        const result = flowNodeV1Schema.safeParse(child);
        return result.success ? [result.data] : [];
      });
      if (!inspectSubflows(childNodes, [...flowStack, version.flowId], depth + 1)) {
        errors.push({ severity: "error", code: "SUBFLOW_DEPTH_EXCEEDED", message: "Profundidade máxima de subfluxo excedida.", nodeId: node.id });
      }
    }
    return depth <= (context.maxSubflowDepth ?? 8);
  };
  inspectSubflows(nodes, context.currentFlowId ? [context.currentFlowId] : [], 1);

  if (!nodes.some((node) => node.type === "end")) {
    warnings.push({ severity: "warning", code: "END_NODE_ABSENT", message: "O fluxo não possui encerramento explícito." });
  }

  const graph: FlowGraphV1 = { ...root.data, nodes };
  return { valid: errors.length === 0, graph: errors.length === 0 ? graph : undefined, errors, warnings };
}
