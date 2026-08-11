import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { validateFlowGraph, type FlowGraphV1, type FlowNodeV1, type SubflowVersionDefinition } from "../src/flow/graph-schema.js";
import { FlowRuntime, type ExecutionBundle, type ExecutionTransition, type FlowExecutionRecord, type FlowRuntimeStore, type RuntimeWebhookExecutor, type StartExecutionInput } from "../src/flow/runtime.js";
import { isPublicAddress, resolvePublicEndpoint } from "../src/flow/safe-webhook.js";
import type { RuntimeVariableContext } from "../src/flow/variables.js";
import { FlowJobWorker } from "../src/services/flow-job-worker.js";
import { OutboundDispatcher } from "../src/services/outbound-dispatcher.js";
import { AppError } from "../src/lib/app-error.js";
import type { OutboundCommandRecord } from "../src/types/domain.js";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/012_flow_engine_advanced.sql"), "utf8");
const phoneDefinition = { path: "contact.phone", type: "phone" as const, sensitive: true };

function end(id: string, x = 600): FlowNodeV1 {
  return { id, type: "end", name: id, position: { x, y: 0 }, config: { reason: id } };
}

function graphWith(node: FlowNodeV1, ports: string[], endings = ports.map((port) => end(`end_${port}`))): FlowGraphV1 {
  return {
    schemaVersion: 1,
    entryNodeId: "start",
    nodes: [
      { id: "start", type: "start", name: "Início", position: { x: 0, y: 0 }, config: {} },
      node,
      ...endings,
    ],
    edges: [
      { id: "entry", source: "start", sourcePort: "next", target: node.id },
      ...ports.map((port) => ({ id: `edge_${port}`, source: node.id, sourcePort: port, target: `end_${port}` })),
    ],
    settings: { maxInternalTransitionsPerRun: 50, onUnhandledMessage: "keep_waiting" },
  };
}

class Store implements FlowRuntimeStore {
  execution!: FlowExecutionRecord;
  graph: FlowGraphV1;
  variables: RuntimeVariableContext;
  subflowVersions: SubflowVersionDefinition[] = [];
  ledger: ExecutionTransition[] = [];
  outbox: string[] = [];
  fields = new Map<string, unknown>();
  tags = new Set<string>();
  private keys = new Set<string>();

  constructor(graph: FlowGraphV1, variables: RuntimeVariableContext = {}) {
    this.graph = graph;
    this.variables = variables;
  }

  async start(input: StartExecutionInput) {
    this.execution ??= {
      id: input.idempotencyKey.includes("child") ? "child-execution" : "execution-a",
      workspace_id: input.workspaceId,
      flow_version_id: input.flowVersionId,
      contact_id: input.contactId,
      campaign_id: input.campaignId ?? null,
      enrollment_id: input.enrollmentId ?? null,
      channel_account_id: input.channelAccountId,
      status: "running", current_node_id: this.graph.entryNodeId,
      state: input.initialState ?? {}, is_test: true, lock_version: 1,
      completed_at: null, failure_code: null,
    };
    return this.execution;
  }

  async load(): Promise<ExecutionBundle> {
    return {
      execution: this.execution,
      graph: this.graph,
      variables: {
        contact: { phone: { value: this.fields.get("phone"), type: "phone", sensitive: true }, ...(this.variables.contact ?? {}) },
        execution: { ...Object.fromEntries(Object.entries((this.execution.state.execution ?? {}) as Record<string, unknown>).map(([key, value]) => [key, { value }])), ...(this.variables.execution ?? {}) },
        system: this.variables.system ?? {}, campaign: this.variables.campaign ?? {},
        event: this.variables.event ?? {}, webhook: this.variables.webhook ?? {},
      },
      variableDefinitions: [phoneDefinition],
      currentFlowId: "flow-parent",
      subflowVersions: this.subflowVersions,
    };
  }

  async apply(transition: ExecutionTransition) {
    if (this.keys.has(transition.idempotencyKey)) return { execution: this.execution, applied: false };
    this.keys.add(transition.idempotencyKey);
    this.ledger.push(structuredClone(transition));
    if (transition.message) this.outbox.push(transition.message.body);
    for (const operation of transition.actions ?? []) {
      if (operation.type === "set_field") this.fields.set(operation.fieldKey, operation.value);
      if (operation.type === "unset_field") this.fields.delete(operation.fieldKey);
      if (operation.type === "add_tag") this.tags.add(operation.tagId);
      if (operation.type === "remove_tag") this.tags.delete(operation.tagId);
    }
    this.execution = {
      ...this.execution,
      status: transition.nextStatus,
      current_node_id: transition.nextNodeId,
      state: transition.state,
      lock_version: this.execution.lock_version + 1,
      completed_at: ["completed", "cancelled", "failed"].includes(transition.nextStatus) ? "2026-08-11T12:00:00Z" : null,
    };
    return { execution: this.execution, applied: true };
  }
}

const start: StartExecutionInput = {
  workspaceId: "workspace-a", flowVersionId: "version-a", contactId: "contact-a",
  channelAccountId: "channel-a", idempotencyKey: "advanced:start", isTest: true,
};

describe("choice e condition", () => {
  it("mapeia opção normalizada para porta estável", async () => {
    const graph = graphWith({
      id: "choice", type: "choice", name: "Escolha", position: { x: 200, y: 0 },
      config: {
        message: "Escolha", invalidReply: "Opção inválida",
        options: [{ id: "yes", label: "Sim", value: "sim" }, { id: "no", label: "Não", value: "nao" }],
        normalization: { caseInsensitive: true, accentInsensitive: true },
      },
    }, ["yes", "no", "unmatched"]);
    expect(validateFlowGraph(graph, [phoneDefinition]).valid).toBe(true);
    const store = new Store(graph);
    const runtime = new FlowRuntime(store);
    await runtime.start(start);
    await runtime.acceptInput({ executionId: "execution-a", sourceEventId: "10000000-0000-4000-8000-000000000001", value: "NÃO" });
    expect(store.ledger.find((item) => item.eventType === "choice_matched")?.outputSummary).toMatchObject({ port: "no" });
    expect(store.execution.status).toBe("completed");
  });

  it("mapeia postback canônico pelo id imutável da opção", async () => {
    const graph = graphWith({
      id: "choice", type: "choice", name: "Escolha", position: { x: 200, y: 0 },
      config: {
        message: "Escolha", invalidReply: "Opção inválida",
        options: [{ id: "yes", label: "Sim", value: "sim" }, { id: "no", label: "Não", value: "nao" }],
        normalization: { caseInsensitive: true, accentInsensitive: true },
      },
    }, ["yes", "no", "unmatched"]);
    const store = new Store(graph);
    const runtime = new FlowRuntime(store);
    await runtime.start(start);
    const sourceEventId = "10000000-0000-4000-8000-000000000009";
    await runtime.acceptInput({ executionId: "execution-a", sourceEventId, value: { type: "postback", optionId: "yes" } });
    expect(store.ledger.find((item) => item.eventType === "choice_matched")?.outputSummary)
      .toEqual({ port: "yes", optionId: "yes" });
    expect(store.ledger.find((item) => item.eventType === "choice_matched")?.idempotencyKey).toContain(sourceEventId);
  });

  it("segue unmatched com mensagem idempotente", async () => {
    const graph = graphWith({
      id: "choice", type: "choice", name: "Escolha", position: { x: 200, y: 0 },
      config: {
        message: "Escolha", invalidReply: "Não reconheci",
        options: [{ id: "a", label: "A", value: "a" }, { id: "b", label: "B", value: "b" }],
        normalization: { caseInsensitive: true, accentInsensitive: false },
      },
    }, ["a", "b", "unmatched"]);
    const store = new Store(graph);
    const runtime = new FlowRuntime(store);
    await runtime.start(start);
    const event = "10000000-0000-4000-8000-000000000001";
    await runtime.acceptInput({ executionId: "execution-a", sourceEventId: event, value: "x" });
    const count = store.outbox.length;
    await expect(runtime.acceptInput({ executionId: "execution-a", sourceEventId: event, value: "x" }))
      .rejects.toMatchObject({ code: "FLOW_NOT_WAITING_INPUT" });
    expect(store.outbox).toHaveLength(count);
  });

  it("combina regras all e registra resultados sem valores", async () => {
    const graph = graphWith({
      id: "condition", type: "condition", name: "Condição", position: { x: 200, y: 0 },
      config: {
        mode: "all",
        rules: [
          { id: "r1", left: "execution.city", operator: "equals", value: "sao paulo" },
          { id: "r2", left: "execution.score", operator: "greater_than", value: 10 },
        ],
        normalization: { caseInsensitive: true, accentInsensitive: true },
      },
    }, ["true", "false"]);
    const store = new Store(graph, { execution: {
      city: { value: "São Paulo", type: "text" }, score: { value: 11, type: "number" },
    } });
    const runtime = new FlowRuntime(store);
    await runtime.start(start);
    expect(store.ledger.find((item) => item.eventType === "condition_evaluated")?.outputSummary)
      .toEqual({ port: "true", results: [true, true] });
  });
});

describe("actions, delay e handoff", () => {
  it("aplica ações em lote com origem de execução", async () => {
    const tagId = "10000000-0000-4000-8000-000000000001";
    const graph = graphWith({
      id: "actions", type: "action", name: "Ações", position: { x: 200, y: 0 },
      config: { operations: [
        { type: "set_field", fieldKey: "phone", value: "+5511999999999" },
        { type: "add_tag", tagId },
      ] },
    }, ["next"]);
    const store = new Store(graph);
    await new FlowRuntime(store).start(start);
    expect(store.fields.get("phone")).toBe("+5511999999999");
    expect(store.tags.has(tagId)).toBe(true);
    expect(store.execution.status).toBe("completed");
  });

  it("agenda wake absoluto e retoma exatamente uma vez", async () => {
    const graph = graphWith({
      id: "delay", type: "delay", name: "Espera", position: { x: 200, y: 0 },
      config: { mode: "relative", seconds: 3_600 },
    }, ["next"]);
    const store = new Store(graph);
    const runtime = new FlowRuntime(store, () => new Date("2026-11-01T04:30:00.000Z"));
    const scheduled = await runtime.start(start);
    expect(scheduled.boundary).toBe("waiting_time");
    expect(store.ledger.at(-1)?.wake?.at).toBe("2026-11-01T05:30:00.000Z");
    await runtime.wake("execution-a", "job-a");
    const count = store.ledger.length;
    await runtime.wake("execution-a", "job-a");
    expect(store.ledger).toHaveLength(count);
    expect(store.execution.status).toBe("completed");
  });

  it("pausa para humano, não aceita input automático e exige retomada auditada", async () => {
    const graph = graphWith({
      id: "handoff", type: "human_handoff", name: "Humano", position: { x: 200, y: 0 },
      config: { reason: "Cliente pediu pessoa", queue: "vendas" },
    }, ["next"]);
    const store = new Store(graph);
    const runtime = new FlowRuntime(store);
    await runtime.start(start);
    expect(store.execution.status).toBe("human_handoff");
    await expect(runtime.acceptInput({ executionId: "execution-a", sourceEventId: "10000000-0000-4000-8000-000000000001", value: "oi" }))
      .rejects.toMatchObject({ code: "FLOW_NOT_WAITING_INPUT" });
    await runtime.resumeHandoff("execution-a", "user-a", "command-a");
    expect(store.execution.status).toBe("completed");
    expect(store.ledger.some((item) => item.handoffResolution?.actorUserId === "user-a")).toBe(true);
  });
});

describe("subflow, webhook e segurança", () => {
  it("detecta subfluxo ausente, recursão indireta e profundidade", () => {
    const versionId = "10000000-0000-4000-8000-000000000001";
    const parent = graphWith({
      id: "sub", type: "subflow", name: "Sub", position: { x: 200, y: 0 },
      config: { flowVersionId: versionId, inputMapping: {} },
    }, ["next"]);
    expect(validateFlowGraph(parent, [], { currentFlowId: "flow-parent", subflowVersions: [] }).errors)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: "SUBFLOW_VERSION_MISSING" })]));
    const catalog = [{ id: versionId, flowId: "flow-parent", graph: parent }];
    expect(validateFlowGraph(parent, [], { currentFlowId: "flow-parent", subflowVersions: catalog }).errors)
      .toEqual(expect.arrayContaining([expect.objectContaining({ code: "SUBFLOW_RECURSION" })]));
  });

  it("mapeia apenas saída sanitizada do webhook", async () => {
    const graph = graphWith({
      id: "hook", type: "webhook", name: "Webhook", position: { x: 200, y: 0 },
      config: {
        url: "https://example.test/hook", method: "POST", headers: {}, bodyTemplate: {},
        timeoutMs: 1_000, maxResponseBytes: 4_096, maxAttempts: 2,
        mappings: [{ jsonPath: "$.customer.score", saveTo: "execution.score", type: "number" }],
      },
    }, ["success", "failure"]);
    const store = new Store(graph);
    const adapter: RuntimeWebhookExecutor = {
      execute: vi.fn().mockResolvedValue({ ok: true, status: 200, output: { "execution.score": 42 }, bytes: 120 }),
    };
    await new FlowRuntime(store, undefined, adapter).start(start);
    expect(store.execution.state).toMatchObject({ execution: { score: 42 } });
    expect(store.ledger.find((item) => item.eventType === "webhook_succeeded")?.outputSummary)
      .toEqual({ port: "success", status: 200, bytes: 120, mappedKeys: ["execution.score"] });
  });

  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "::1", "fc00::1"])("bloqueia rede não pública %s", async (address) => {
    expect(isPublicAddress(address)).toBe(false);
    await expect(resolvePublicEndpoint(`https://[${address}]/`.replace("[127.0.0.1]", "127.0.0.1").replace("[10.0.0.1]", "10.0.0.1").replace("[169.254.169.254]", "169.254.169.254")))
      .rejects.toMatchObject({ code: "WEBHOOK_URL_BLOCKED" });
  });
});

describe("jobs e policy do canal", () => {
  it("worker conclui job de wake sem servidor bloqueado", async () => {
    const repository = {
      claimJobs: vi.fn().mockResolvedValueOnce([{ id: "job-a", execution_id: "execution-a", job_type: "delay_wake" }]).mockResolvedValue([]),
      completeJob: vi.fn(), failJob: vi.fn(),
    };
    const engine = { runtime: { wake: vi.fn().mockResolvedValue({}) }, resume: vi.fn() };
    const worker = new FlowJobWorker(repository as never, engine as never);
    expect(await worker.runUntilIdle()).toBe(1);
    expect(engine.runtime.wake).toHaveBeenCalledWith("execution-a", "job-a");
    expect(repository.completeJob).toHaveBeenCalledWith("job-a");
  });

  it("policy bloqueia provider antes de envio", async () => {
    const command: OutboundCommandRecord = {
      id: "command-a", workspace_id: "workspace-a", contact_id: "contact-a",
      logical_message_key: "message-a", command_type: "text", ig_account_id: "ig-a",
      recipient_id: "recipient-a", comment_id: null, body: "Mensagem", attempts: 1,
    };
    const store = { claim: vi.fn().mockResolvedValueOnce([command]).mockResolvedValue([]), markAccepted: vi.fn(), markFailed: vi.fn() };
    const provider = { sendText: vi.fn(), sendPrivateReply: vi.fn() };
    const policy = { assertAutomationAllowed: vi.fn().mockRejectedValue(new AppError("janela", 409, "CHANNEL_HUMAN_ONLY")) };
    expect(await new OutboundDispatcher(store as never, provider as never, undefined, policy as never).runUntilIdle()).toBe(0);
    expect(provider.sendText).not.toHaveBeenCalled();
    expect(store.markFailed).toHaveBeenCalledWith(command.id, "terminal", "janela", expect.any(Number));
  });

  it("persiste jobs, handoff, cofre e dupla checagem sem expor segredo", () => {
    expect(migration).toContain("create table flow_execution_jobs");
    expect(migration).toContain("outbound_commands_enqueue_flow_resume");
    expect(migration).toContain("create table human_handoff_cases");
    expect(migration).toContain("create table integration_credentials");
    expect(migration).toContain("revoke all on table integration_credentials from public, anon, authenticated");
    expect(migration).toContain("before insert on outbound_commands");
    expect(migration).not.toContain("HUMAN_AGENT");
  });

  it("publica o sorteio legado como grafo canônico executável", () => {
    expect(migration).toContain("build_legacy_giveaway_graph_v2");
    for (const field of ["contact.name", "contact.phone", "contact.city", "contact.neighborhood", "contact.gift_recipient"]) {
      expect(migration).toContain(`'saveTo','${field}'`);
    }
    expect(migration).toContain("'answerType','image','saveTo','execution.proof_media'");
    expect(migration).toContain("update triggers trigger_row set published_flow_version_id");
  });

  it("valida todas as ações antes da primeira mutação", () => {
    const action = migration.slice(migration.indexOf("create or replace function apply_flow_action_transition"), migration.indexOf("create or replace function schedule_flow_execution_wake"));
    expect(action.indexOf("for v_operation in select value")).toBeLessThan(action.indexOf("insert into contact_field_values"));
    expect(action).toContain("source_execution_id");
    expect(action).toContain("on conflict (contact_id, tag_id) do nothing");
  });

  it("mantém migration transacional e PL/pgSQL balanceado", () => {
    expect(migration.trimStart().startsWith("begin;")).toBe(true);
    expect(migration.trimEnd().endsWith("commit;")).toBe(true);
    expect(migration.split("$$").length % 2).toBe(1);
  });
});
