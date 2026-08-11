import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { duplicateFlowGraph } from "../src/flow/graph-copy.js";
import { validateFlowGraph, type FlowGraphV1 } from "../src/flow/graph-schema.js";
import { simulateFlow } from "../src/flow/simulator.js";
import { FLOW_TEMPLATES } from "../src/flow/templates.js";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/013_builder_release_and_testing.sql"), "utf8");
const domainRoutes = readFileSync(resolve(process.cwd(), "src/routes/generic-domain.routes.ts"), "utf8");
const runtimeRoutes = readFileSync(resolve(process.cwd(), "src/routes/flow-runtime.routes.ts"), "utf8");
const engine = readFileSync(resolve(process.cwd(), "src/services/flow-engine.service.ts"), "utf8");
const page = readFileSync(resolve(process.cwd(), "web/src/components/FlowBuilderPage.tsx"), "utf8");
const releasePanel = readFileSync(resolve(process.cwd(), "web/src/components/FlowReleasePanel.tsx"), "utf8");

describe("templates versionados", () => {
  it("entrega os cinco modelos V1 válidos e sem identificadores de negócio inventados", () => {
    expect(FLOW_TEMPLATES.map((item) => item.key)).toEqual([
      "comment_direct", "giveaway", "lead_magnet", "coupon", "qualification",
    ]);
    for (const template of FLOW_TEMPLATES) {
      expect(template.version).toBe(1);
      expect(validateFlowGraph(template.graph).valid).toBe(true);
      const text = JSON.stringify(template.graph);
      expect(text).not.toMatch(/wa\.me|https?:\/\/[^\"]*(checkout|cupom)|@[A-Za-z0-9_.-]{3,}/i);
    }
  });

  it("duplica nós e arestas com IDs independentes e referências remapeadas", () => {
    let sequence = 0;
    const source = FLOW_TEMPLATES[0]!.graph;
    const copy = duplicateFlowGraph(source, () => `00000000-0000-4000-8000-${String(++sequence).padStart(12, "0")}`);
    expect(copy.nodes.map((node) => node.id)).not.toEqual(source.nodes.map((node) => node.id));
    expect(copy.edges.map((edge) => edge.id)).not.toEqual(source.edges.map((edge) => edge.id));
    expect(new Set(copy.nodes.map((node) => node.id))).toContain(copy.entryNodeId);
    expect(copy.edges.every((edge) => copy.nodes.some((node) => node.id === edge.source)
      && copy.nodes.some((node) => node.id === edge.target))).toBe(true);
    expect(validateFlowGraph(copy).valid).toBe(true);
  });
});

describe("simulador determinístico", () => {
  it("usa o mesmo grafo e produz trace sem dependências externas", () => {
    const graph = FLOW_TEMPLATES[0]!.graph;
    const result = simulateFlow({ graph, inputs: ["Maria"], startedAt: "2026-01-01T00:00:00.000Z" });
    expect(result.completed).toBe(true);
    expect(result.trace.map((item) => item.event)).toEqual(["started", "message", "answer", "completed"]);
    expect(result.state.variables["execution.name"]).toBe("Maria");
    expect(result.state.virtualTime).toBe("2026-01-01T00:00:00.000Z");
  });

  it("simula delay no relógio virtual e para em fronteira externa", () => {
    const base = FLOW_TEMPLATES[0]!.graph;
    const graph: FlowGraphV1 = {
      ...structuredClone(base),
      nodes: [base.nodes[0]!, {
        id: "delay", type: "delay", name: "Espera", position: { x: 200, y: 0 },
        config: { mode: "relative", seconds: 60 },
      }, {
        id: "handoff", type: "human_handoff", name: "Humano", position: { x: 400, y: 0 },
        config: { reason: "teste", queue: "default" },
      }, base.nodes.at(-1)!],
      edges: [
        { id: "a", source: "start", sourcePort: "next", target: "delay" },
        { id: "b", source: "delay", sourcePort: "next", target: "handoff" },
        { id: "c", source: "handoff", sourcePort: "next", target: "end" },
      ],
    };
    const result = simulateFlow({ graph, startedAt: "2026-01-01T00:00:00.000Z" });
    expect(result.boundary).toBe("external_boundary");
    expect(result.state.virtualTime).toBe("2026-01-01T00:01:00.000Z");
    expect(result.trace.at(-1)?.output).toEqual({ reason: "human_handoff_not_executed" });
  });
});

describe("release, histórico e teste controlado", () => {
  it("rollback insere snapshot novo e nunca altera flow_versions", () => {
    const rollbackBody = migration.slice(migration.indexOf("create or replace function rollback_flow_version"), migration.indexOf("create or replace function archive_flow"));
    expect(rollbackBody).toContain("insert into flow_versions");
    expect(rollbackBody).toContain("source_version_id");
    expect(rollbackBody).not.toMatch(/update\s+flow_versions/i);
    expect(migration).toContain("drop constraint flow_versions_flow_id_content_hash_key");
  });

  it("arquivamento desativa triggers e exige política explícita", () => {
    expect(migration).toContain("p_active_execution_policy not in ('continue', 'cancel')");
    expect(migration).toContain("update triggers set is_active = false");
    expect(migration).toContain("completion_reason = 'flow_archived'");
  });

  it("teste real aceita apenas recipient autorizado, usa versão publicada e marca is_test", () => {
    expect(runtimeRoutes).toContain('requireWorkspacePermission("campaigns.manage")');
    expect(runtimeRoutes).toContain("recipientId");
    expect(runtimeRoutes).not.toContain("flowVersionId: uuid");
    expect(engine).toContain("controlledTestContext");
    expect(engine).toContain("isTest: true");
    expect(migration).toContain("flow_test_recipients");
    expect(migration).toContain("revoke all on table flow_test_recipients from public, anon, authenticated");
  });

  it("expõe release alpha completa na API e no builder", () => {
    for (const path of ["/versions", "/duplicate", "/rollback", "/archive", "/simulations", "/templates/:key/install"]) {
      expect(domainRoutes).toContain(path);
    }
    expect(page).toContain("Publicar exatamente o draft");
    expect(page).toContain("Começar por um template");
    expect(releasePanel).toContain("Versões publicadas são imutáveis");
    expect(releasePanel).toContain("Não cria contato, fila, envio nem métrica");
    expect(releasePanel).toContain("is_test=true");
  });
});
