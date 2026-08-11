import type { BuilderNodeType, FlowEdge, FlowGraph, FlowNode } from "../types";

export const NODE_LABELS: Record<BuilderNodeType, string> = {
  start: "Início",
  message: "Mensagem",
  question: "Pergunta",
  choice: "Escolha",
  condition: "Condição",
  action: "Ação",
  delay: "Espera",
  webhook: "Webhook",
  subflow: "Subfluxo",
  human_handoff: "Atendimento",
  end: "Fim",
};

export const ADDABLE_NODE_TYPES = Object.keys(NODE_LABELS).filter((type) => type !== "start") as BuilderNodeType[];

export function nodePorts(node: FlowNode) {
  if (node.type === "end") return [];
  if (node.type === "choice") {
    const options = Array.isArray(node.config.options) ? node.config.options as Array<{ id?: unknown }> : [];
    return [...options.map((option) => String(option.id ?? "")).filter(Boolean), "unmatched"];
  }
  if (node.type === "condition") return ["true", "false"];
  if (node.type === "webhook") return ["success", "failure"];
  return ["next"];
}

export function defaultNodeConfig(type: BuilderNodeType): Record<string, unknown> {
  switch (type) {
    case "start": return {};
    case "message": return { text: "Escreva sua mensagem", onMissingVariable: "fail" };
    case "question": return {
      message: "Faça uma pergunta", answerType: "text", saveTo: "execution.answer",
      invalidReply: "Não consegui validar. Tente novamente.", onMissingVariable: "fail",
    };
    case "choice": return {
      message: "Escolha uma opção", invalidReply: "Escolha uma das opções.",
      options: [{ id: "option_a", label: "Opção A", value: "a" }, { id: "option_b", label: "Opção B", value: "b" }],
      normalization: { caseInsensitive: true, accentInsensitive: true },
    };
    case "condition": return {
      mode: "all", rules: [{ id: "rule_a", left: "execution.answer", operator: "exists" }],
      normalization: { caseInsensitive: true, accentInsensitive: true },
    };
    case "action": return { operations: [{ type: "set_field", fieldKey: "name", value: "" }] };
    case "delay": return { mode: "relative", seconds: 3_600 };
    case "webhook": return {
      url: "https://example.com/webhook", method: "POST", headers: {}, timeoutMs: 5_000,
      maxResponseBytes: 262_144, maxAttempts: 3, mappings: [],
    };
    case "subflow": return { flowVersionId: "", inputMapping: {} };
    case "human_handoff": return { reason: "Atendimento solicitado", queue: "default" };
    case "end": return { reason: "flow_completed" };
  }
}

export function createNode(type: BuilderNodeType, position: { x: number; y: number }): FlowNode {
  const suffix = crypto.randomUUID().replaceAll("-", "").slice(0, 10);
  return {
    id: `${type}_${suffix}`,
    type,
    name: NODE_LABELS[type],
    position,
    config: defaultNodeConfig(type),
  };
}

export function starterGraph(): FlowGraph {
  const start: FlowNode = { id: "start", type: "start", name: "Início", position: { x: 100, y: 180 }, config: {} };
  const end: FlowNode = { id: "end", type: "end", name: "Fim", position: { x: 520, y: 180 }, config: { reason: "flow_completed" } };
  return {
    schemaVersion: 1,
    entryNodeId: start.id,
    nodes: [start, end],
    edges: [{ id: "edge_start_end", source: start.id, sourcePort: "next", target: end.id }],
    settings: { maxInternalTransitionsPerRun: 50, onUnhandledMessage: "keep_waiting" },
  };
}

export function removeNode(graph: FlowGraph, nodeId: string): FlowGraph {
  if (nodeId === graph.entryNodeId) return graph;
  return {
    ...graph,
    nodes: graph.nodes.filter((node) => node.id !== nodeId),
    edges: graph.edges.filter((edge) => edge.source !== nodeId && edge.target !== nodeId),
  };
}

export function connectNodes(graph: FlowGraph, sourceId: string, sourcePort: string, targetId: string) {
  const source = graph.nodes.find((node) => node.id === sourceId);
  const target = graph.nodes.find((node) => node.id === targetId);
  if (!source || !target) return { graph, error: "Origem ou destino não existe." };
  if (sourceId === targetId) return { graph, error: "Um nó não pode conectar a si mesmo." };
  if (!nodePorts(source).includes(sourcePort)) return { graph, error: "A porta não é compatível com este tipo de nó." };
  if (graph.edges.some((edge) => edge.source === sourceId && edge.sourcePort === sourcePort)) {
    return { graph, error: "Esta porta já possui uma conexão." };
  }
  const edge: FlowEdge = {
    id: `edge_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`,
    source: sourceId,
    sourcePort,
    target: targetId,
  };
  return { graph: { ...graph, edges: [...graph.edges, edge] }, error: null };
}

export function replaceNode(graph: FlowGraph, changed: FlowNode) {
  return { ...graph, nodes: graph.nodes.map((node) => node.id === changed.id ? changed : node) };
}
