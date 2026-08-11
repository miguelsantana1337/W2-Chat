import { describe, expect, it } from "vitest";

import { connectNodes, createNode, nodePorts, removeNode, starterGraph } from "./model";

describe("modelo do canvas", () => {
  it("cria grafo inicial executável e posições persistidas", () => {
    const graph = starterGraph();
    expect(graph.entryNodeId).toBe("start");
    expect(graph.nodes).toHaveLength(2);
    expect(graph.nodes.every((node) => Number.isFinite(node.position.x))).toBe(true);
    expect(graph.edges).toEqual([expect.objectContaining({ sourcePort: "next" })]);
  });

  it("remove nó e todas as conexões após confirmação da UI", () => {
    const graph = starterGraph();
    expect(removeNode(graph, "end")).toMatchObject({ nodes: [expect.objectContaining({ id: "start" })], edges: [] });
    expect(removeNode(graph, "start")).toBe(graph);
  });

  it("impede porta incompatível, duplicada e self-loop", () => {
    const graph = starterGraph();
    expect(connectNodes(graph, "start", "false", "end").error).toContain("porta");
    expect(connectNodes(graph, "start", "next", "end").error).toContain("já possui");
    expect(connectNodes({ ...graph, edges: [] }, "start", "next", "start").error).toContain("si mesmo");
  });

  it("expõe portas estáveis por tipo", () => {
    const choice = createNode("choice", { x: 0, y: 0 });
    expect(nodePorts(choice)).toEqual(["option_a", "option_b", "unmatched"]);
    expect(nodePorts(createNode("condition", { x: 0, y: 0 }))).toEqual(["true", "false"]);
    expect(nodePorts(createNode("webhook", { x: 0, y: 0 }))).toEqual(["success", "failure"]);
    expect(nodePorts(createNode("end", { x: 0, y: 0 }))).toEqual([]);
  });

  it("mantém 200 nós em estrutura simples e serializável", () => {
    const nodes = Array.from({ length: 200 }, (_, index) => createNode("message", { x: index * 12, y: index % 8 * 100 }));
    const graph = { ...starterGraph(), nodes: [starterGraph().nodes[0]!, ...nodes] };
    expect(JSON.parse(JSON.stringify(graph)).nodes).toHaveLength(201);
  });
});
