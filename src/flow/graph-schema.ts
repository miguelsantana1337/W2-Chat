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
    answerType: z.enum(["text", "number", "boolean", "date", "datetime", "phone", "email", "url"]),
    saveTo: z.string().regex(/^(contact|execution)\.[a-z][a-z0-9_]{1,63}$/),
    invalidReply: z.string().min(1).max(2_000),
    onMissingVariable: z.enum(["fail", "empty"]).default("fail"),
  }).strict(),
}).strict();

export const endNodeSchema = z.object({
  ...baseNode,
  type: z.literal("end"),
  config: z.object({
    reason: z.string().trim().min(1).max(160).default("flow_completed"),
  }).strict(),
}).strict();

export const sprint7NodeSchema = z.discriminatedUnion("type", [
  startNodeSchema,
  messageNodeSchema,
  questionNodeSchema,
  endNodeSchema,
]);

export const edgeSchema = z.object({
  id: nodeId,
  source: nodeId,
  sourcePort: z.literal("next"),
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

export type Sprint7FlowNode = z.infer<typeof sprint7NodeSchema>;
export type FlowEdgeV1 = z.infer<typeof edgeSchema>;
export type FlowGraphV1 = Omit<z.infer<typeof flowGraphV1Schema>, "nodes"> & {
  nodes: Sprint7FlowNode[];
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
    const count = outgoing.get(node.id)?.length ?? 0;
    if (node.type === "end" && count > 0) {
      errors.push({ severity: "error", code: "END_HAS_OUTPUT", message: "Nó end não aceita saída.", nodeId: node.id });
    } else if (node.type !== "end" && count !== 1) {
      errors.push({ severity: "error", code: "NODE_OUTPUT_INVALID", message: "Este nó exige exatamente uma saída next.", nodeId: node.id });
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

  const variables = new Map([...builtInVariables, ...variableDefinitions].map((item) => [item.path, item]));
  for (const node of nodes) {
    const templates = node.type === "message" ? [node.config.text]
      : node.type === "question" ? [node.config.message, node.config.invalidReply] : [];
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
      } else if (definition.type !== node.config.answerType) {
        errors.push({ severity: "error", code: "QUESTION_TARGET_TYPE_MISMATCH", message: "Tipo da pergunta difere do campo de destino.", nodeId: node.id });
      }
    }
  }

  if (!nodes.some((node) => node.type === "end")) {
    warnings.push({ severity: "warning", code: "END_NODE_ABSENT", message: "O fluxo não possui encerramento explícito." });
  }

  const graph: FlowGraphV1 = { ...root.data, nodes };
  return { valid: errors.length === 0, graph: errors.length === 0 ? graph : undefined, errors, warnings };
}
