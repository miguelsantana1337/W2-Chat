import { randomUUID } from "node:crypto";

import type { FlowGraphV1 } from "./graph-schema.js";

function safeId(prefix: string, value: string) {
  return `${prefix}_${value.replaceAll("-", "")}`;
}

export function duplicateFlowGraph(
  graph: FlowGraphV1,
  idFactory: () => string = randomUUID,
): FlowGraphV1 {
  const nodeIds = new Map(graph.nodes.map((node) => [node.id, safeId("n", idFactory())]));
  return {
    ...structuredClone(graph),
    entryNodeId: nodeIds.get(graph.entryNodeId) ?? graph.entryNodeId,
    nodes: graph.nodes.map((node) => ({
      ...structuredClone(node),
      id: nodeIds.get(node.id)!,
    })),
    edges: graph.edges.map((edge) => ({
      ...structuredClone(edge),
      id: safeId("e", idFactory()),
      source: nodeIds.get(edge.source) ?? edge.source,
      target: nodeIds.get(edge.target) ?? edge.target,
    })),
  };
}
