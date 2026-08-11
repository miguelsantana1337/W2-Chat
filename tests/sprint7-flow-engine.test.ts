import { describe, expect, it } from "vitest";

import { validateFlowGraph, type FlowGraphV1, type VariableDefinition } from "../src/flow/graph-schema.js";
import {
  FlowRuntime,
  type ExecutionBundle,
  type ExecutionTransition,
  type FlowExecutionRecord,
  type FlowRuntimeStore,
  type StartExecutionInput,
} from "../src/flow/runtime.js";
import { redactedVariableSummary, renderTemplate, type RuntimeVariableContext } from "../src/flow/variables.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const engineMigration = readFileSync(resolve(process.cwd(), "supabase/migrations/011_flow_engine_core.sql"), "utf8");

const phoneDefinition: VariableDefinition = { path: "contact.phone", type: "phone", sensitive: true };

function simpleGraph(): FlowGraphV1 {
  return {
    schemaVersion: 1,
    entryNodeId: "start",
    nodes: [
      { id: "start", type: "start", name: "Início", position: { x: 0, y: 0 }, config: {} },
      {
        id: "welcome",
        type: "message",
        name: "Boas-vindas",
        position: { x: 200, y: 0 },
        config: { text: "Olá!", onMissingVariable: "fail" },
      },
      {
        id: "phone",
        type: "question",
        name: "WhatsApp",
        position: { x: 400, y: 0 },
        config: {
          message: "Qual é seu WhatsApp?",
          answerType: "phone",
          saveTo: "contact.phone",
          invalidReply: "Envie no formato +5511999999999.",
          onMissingVariable: "fail",
        },
      },
      { id: "end", type: "end", name: "Fim", position: { x: 600, y: 0 }, config: { reason: "captured" } },
    ],
    edges: [
      { id: "edge_start", source: "start", sourcePort: "next", target: "welcome" },
      { id: "edge_welcome", source: "welcome", sourcePort: "next", target: "phone" },
      { id: "edge_phone", source: "phone", sourcePort: "next", target: "end" },
    ],
    settings: { maxInternalTransitionsPerRun: 50, onUnhandledMessage: "keep_waiting" },
  };
}

describe("validador estrutural V1", () => {
  it("aceita start, message, question e end tipados", () => {
    const result = validateFlowGraph(simpleGraph(), [phoneDefinition]);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual([]);
  });

  it.each([
    ["NODE_ID_DUPLICATE", (graph: FlowGraphV1) => { graph.nodes[1]!.id = "start"; }],
    ["ENTRY_NODE_MISSING", (graph: FlowGraphV1) => { graph.entryNodeId = "missing"; }],
    ["EDGE_ENDPOINT_INVALID", (graph: FlowGraphV1) => { graph.edges[0]!.target = "missing"; }],
    ["NODE_UNREACHABLE", (graph: FlowGraphV1) => { graph.edges = graph.edges.filter((edge) => edge.target !== "phone"); }],
    ["NODE_OUTPUT_INVALID", (graph: FlowGraphV1) => { graph.edges = graph.edges.filter((edge) => edge.source !== "welcome"); }],
  ])("detecta %s com referência localizável", (code, mutate) => {
    const graph = structuredClone(simpleGraph());
    mutate(graph);
    const result = validateFlowGraph(graph, [phoneDefinition]);
    expect(result.errors.some((error) => error.code === code)).toBe(true);
    expect(result.errors.find((error) => error.code === code)).toMatchObject({ message: expect.any(String) });
  });

  it("bloqueia tipo e configuração desconhecidos", () => {
    const unknownType = structuredClone(simpleGraph()) as unknown as { nodes: Array<Record<string, unknown>> };
    unknownType.nodes[1]!.type = "javascript";
    expect(validateFlowGraph(unknownType, [phoneDefinition]).errors.some((issue) => issue.code === "NODE_TYPE_UNKNOWN")).toBe(true);

    const unknownConfig = structuredClone(simpleGraph()) as unknown as { nodes: Array<{ config: Record<string, unknown> }> };
    unknownConfig.nodes[1]!.config.script = "alert(1)";
    expect(validateFlowGraph(unknownConfig, [phoneDefinition]).errors.some((issue) => issue.code === "NODE_CONFIG_INVALID")).toBe(true);
  });

  it("recusa variável e target inexistentes ou incompatíveis", () => {
    const graph = structuredClone(simpleGraph());
    const message = graph.nodes[1]!;
    if (message.type === "message") message.config.text = "Olá {{contact.unknown}}";
    const question = graph.nodes[2]!;
    if (question.type === "question") question.config.answerType = "email";
    const result = validateFlowGraph(graph, [phoneDefinition]);
    expect(result.errors.map((issue) => issue.code)).toEqual(expect.arrayContaining([
      "VARIABLE_UNKNOWN", "QUESTION_TARGET_TYPE_MISMATCH",
    ]));
  });
});

class FakeRuntimeStore implements FlowRuntimeStore {
  execution: FlowExecutionRecord | null = null;
  readonly ledger: ExecutionTransition[] = [];
  readonly outbox: Array<NonNullable<ExecutionTransition["message"]>> = [];
  readonly fields = new Map<string, unknown>();
  private readonly applied = new Set<string>();
  now = "2026-08-11T12:00:00.000Z";

  constructor(readonly graph: FlowGraphV1) {}

  async start(input: StartExecutionInput) {
    if (this.execution) return this.execution;
    this.execution = {
      id: "execution-a",
      workspace_id: input.workspaceId,
      flow_version_id: input.flowVersionId,
      contact_id: input.contactId,
      campaign_id: input.campaignId ?? null,
      enrollment_id: input.enrollmentId ?? null,
      channel_account_id: input.channelAccountId,
      status: "running",
      current_node_id: this.graph.entryNodeId,
      state: input.initialState ?? {},
      is_test: input.isTest ?? false,
      lock_version: 1,
      completed_at: null,
      failure_code: null,
    };
    return this.execution;
  }

  async load(): Promise<ExecutionBundle> {
    if (!this.execution) throw new Error("execution missing");
    const variables: RuntimeVariableContext = {
      system: {
        timestamp: { value: this.now, type: "datetime" },
        workspace_id: { value: this.execution.workspace_id, type: "text" },
        execution_id: { value: this.execution.id, type: "text" },
        channel: { value: "instagram", type: "text" },
      },
      contact: { phone: { value: this.fields.get("phone"), type: "phone", sensitive: true } },
      campaign: { id: { value: this.execution.campaign_id, type: "text" } },
      execution: {}, event: {}, webhook: {},
    };
    return { execution: this.execution, graph: this.graph, variables, variableDefinitions: [phoneDefinition] };
  }

  async apply(transition: ExecutionTransition) {
    if (!this.execution) throw new Error("execution missing");
    if (this.applied.has(transition.idempotencyKey)) return { execution: this.execution, applied: false };
    if (transition.expectedLockVersion !== this.execution.lock_version) throw new Error("revision conflict");
    this.applied.add(transition.idempotencyKey);
    this.ledger.push(structuredClone(transition));
    if (transition.message) this.outbox.push(transition.message);
    if (transition.fieldWrite) this.fields.set(transition.fieldWrite.key, transition.fieldWrite.value);
    this.execution = {
      ...this.execution,
      status: transition.nextStatus,
      current_node_id: transition.nextNodeId,
      state: transition.state,
      lock_version: this.execution.lock_version + 1,
      completed_at: transition.nextStatus === "completed" ? this.now : null,
    };
    return { execution: this.execution, applied: true };
  }
}

const startInput: StartExecutionInput = {
  workspaceId: "workspace-a",
  flowVersionId: "version-a",
  contactId: "contact-a",
  channelAccountId: "channel-a",
  idempotencyKey: "trigger:event-a",
  isTest: true,
};
const eventId = "10000000-0000-4000-8000-000000000001";

describe("runtime determinístico e harness fake", () => {
  it("percorre mensagem, pergunta, field e end com ledger completo", async () => {
    const store = new FakeRuntimeStore(simpleGraph());
    const runtime = new FlowRuntime(store);

    const first = await runtime.start(startInput);
    expect(first.boundary).toBe("outbox");
    expect(store.outbox.map((item) => item.body)).toEqual(["Olá!"]);
    expect(store.execution?.current_node_id).toBe("phone");

    const prompt = await runtime.run("execution-a", "delivery:welcome");
    expect(prompt.boundary).toBe("waiting_input");
    expect(store.execution?.status).toBe("waiting_input");

    const invalid = await runtime.acceptInput({ executionId: "execution-a", sourceEventId: eventId, value: "1199" });
    expect(invalid.boundary).toBe("waiting_input");
    expect(store.fields.has("phone")).toBe(false);
    expect(store.outbox.at(-1)?.body).toContain("+5511");

    const validEvent = "20000000-0000-4000-8000-000000000002";
    const completed = await runtime.acceptInput({ executionId: "execution-a", sourceEventId: validEvent, value: "+5511999999999" });
    expect(completed.boundary).toBe("completed");
    expect(store.fields.get("phone")).toBe("+5511999999999");
    expect(store.execution).toMatchObject({ status: "completed", current_node_id: "end" });
    expect(store.ledger.map((item) => item.eventType)).toEqual([
      "node_completed", "message_queued", "question_prompted", "input_rejected",
      "input_accepted", "execution_completed",
    ]);
  });

  it("não duplica invalid reply para o mesmo evento", async () => {
    const store = new FakeRuntimeStore(simpleGraph());
    const runtime = new FlowRuntime(store);
    await runtime.start(startInput);
    await runtime.run("execution-a", "delivery:welcome");
    await runtime.acceptInput({ executionId: "execution-a", sourceEventId: eventId, value: "inválido" });
    const count = store.outbox.length;
    const repeated = await runtime.acceptInput({ executionId: "execution-a", sourceEventId: eventId, value: "inválido" });
    expect(repeated.applied).toBe(false);
    expect(store.outbox).toHaveLength(count);
  });

  it("não pula pergunta quando recebe tipo inesperado", async () => {
    const store = new FakeRuntimeStore(simpleGraph());
    const runtime = new FlowRuntime(store);
    await runtime.start(startInput);
    await runtime.run("execution-a", "delivery:welcome");
    await runtime.acceptInput({ executionId: "execution-a", sourceEventId: eventId, value: { media: "image" } });
    expect(store.execution).toMatchObject({ status: "waiting_input", current_node_id: "phone" });
  });
});

describe("variáveis tipadas", () => {
  it("formata valores e nunca executa conteúdo HTML/JS", () => {
    const rendered = renderTemplate({
      template: "Oi {{contact.name}}, total {{execution.total}}",
      variables: {
        contact: { name: { value: "<script>alert(1)</script>", type: "text" } },
        execution: { total: { value: 1234.5, type: "number" } },
      },
      missing: "fail",
      locale: "pt-BR",
      timezone: "America/Sao_Paulo",
    });
    expect(rendered.text).toBe("Oi <script>alert(1)</script>, total 1.234,5");
    expect(rendered.text).not.toContain("[object Object]");
  });

  it("falha fechado em variável ausente e redige campo sensível", () => {
    expect(() => renderTemplate({ template: "{{contact.missing}}", variables: {}, missing: "fail" }))
      .toThrowError(expect.objectContaining({ code: "FLOW_VARIABLE_MISSING" }));
    expect(redactedVariableSummary({ contact: { phone: { value: "+5511999999999", sensitive: true } } }))
      .toEqual({ contact: { phone: "[REDACTED]" } });
  });
});

describe("persistência transacional do motor", () => {
  it("fixa execução à versão e protege ownership composto", () => {
    expect(engineMigration).toContain("flow_version_id uuid not null");
    expect(engineMigration).toContain("foreign key (workspace_id, flow_version_id)");
    expect(engineMigration).toContain("foreign key (workspace_id, execution_id)");
    expect(engineMigration).toContain("unique (workspace_id, start_idempotency_key)");
  });

  it("mantém ledger sequencial, append-only e idempotente", () => {
    expect(engineMigration).toContain("unique (execution_id, sequence)");
    expect(engineMigration).toContain("unique (workspace_id, idempotency_key)");
    expect(engineMigration).toContain("execution_events_append_only");
    expect(engineMigration).toContain("FLOW_EXECUTION_REVISION_CONFLICT");
  });

  it("grava field, ledger, execução e outbox na mesma função transacional", () => {
    const apply = engineMigration.slice(engineMigration.indexOf("create or replace function apply_flow_execution_transition"));
    expect(apply.indexOf("insert into contact_field_values")).toBeGreaterThan(0);
    expect(apply.indexOf("insert into outbound_commands")).toBeGreaterThan(0);
    expect(apply.indexOf("insert into execution_events")).toBeGreaterThan(0);
    expect(apply.indexOf("update flow_executions")).toBeGreaterThan(0);
    expect(apply).toContain("perform assert_contact_can_receive");
  });

  it("está em transação e com delimitadores balanceados", () => {
    expect(engineMigration.trimStart().startsWith("begin;")).toBe(true);
    expect(engineMigration.trimEnd().endsWith("commit;")).toBe(true);
    expect(engineMigration.split("$$").length % 2).toBe(1);
  });
});
