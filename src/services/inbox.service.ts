import { randomUUID } from "node:crypto";

import { renderTemplate, type RuntimeVariableContext, type RuntimeVariableValue } from "../flow/variables.js";
import { AppError } from "../lib/app-error.js";
import type { InboxFilters, InboxRepository } from "../repositories/inbox.repository.js";
import type { FlowEngineService } from "./flow-engine.service.js";

export class InboxService {
  constructor(private readonly repository: InboxRepository, private readonly engine: FlowEngineService) {}

  list(workspaceId: string, userId: string, filters: InboxFilters) { return this.repository.list(workspaceId, userId, filters); }
  get(workspaceId: string, conversationId: string) { return this.repository.get(workspaceId, conversationId); }
  transcript(workspaceId: string, conversationId: string, cursorAt?: string, cursorId?: string, limit?: number) {
    return this.repository.transcript(workspaceId, conversationId, cursorAt, cursorId, limit);
  }
  markRead(workspaceId: string, conversationId: string, userId: string) { return this.repository.markRead(workspaceId, conversationId, userId); }

  control(input: Parameters<InboxRepository["control"]>[0]) { return this.repository.control(input); }

  take(input: { workspaceId: string; conversationId: string; expectedRevision: number; actorUserId: string; commandId: string }) {
    return this.repository.control({ ...input, assignedTo: input.actorUserId, assignmentProvided: true,
      status: "open", automationStatus: "paused_by_human", pauseReason: "human_takeover" });
  }

  addNote(input: Parameters<InboxRepository["addNote"]>[0]) { return this.repository.addNote(input); }
  policyDecision(workspaceId: string, conversationId: string) { return this.repository.policyDecision(workspaceId, conversationId); }

  private async variables(workspaceId: string, conversationId: string): Promise<RuntimeVariableContext> {
    const source = await this.repository.contactVariables(workspaceId, conversationId);
    const contact: Record<string, RuntimeVariableValue> = {
      display_name: { value: source.contact.display_name, type: "text" },
      email: { value: source.contact.email_normalized, type: "email", sensitive: true },
      phone: { value: source.contact.phone_e164, type: "phone", sensitive: true },
    };
    for (const field of source.fields) {
      const definition = field.custom_field_definitions as unknown as { key: string; type: RuntimeVariableValue["type"]; is_sensitive: boolean } | null;
      if (definition) contact[definition.key] = { value: field.value, type: definition.type, sensitive: definition.is_sensitive };
    }
    return { contact, system: { timestamp: { value: new Date().toISOString(), type: "datetime" }, channel: { value: "instagram", type: "text" } }, execution: {}, campaign: {}, event: {}, webhook: {} };
  }

  async send(input: { workspaceId: string; conversationId: string; actorUserId: string; commandId: string; body: string }) {
    const decision = await this.repository.policyDecision(input.workspaceId, input.conversationId) as { decision?: string; reason?: string } | null;
    if (decision?.decision !== "allowed") {
      throw new AppError("O canal não permite o envio neste momento.", 409, "HUMAN_REPLY_POLICY_BLOCKED", { reason: decision?.reason ?? "unknown" }, true);
    }
    const rendered = renderTemplate({ template: input.body, variables: await this.variables(input.workspaceId, input.conversationId), missing: "fail" });
    if (rendered.text.trim().length === 0 || rendered.text.length > 2_000) throw new AppError("Resposta vazia ou longa demais.", 400, "INBOX_REPLY_INVALID");
    return this.repository.queueHumanReply({ ...input, logicalMessageKey: `human:${input.conversationId}:${input.commandId}`, body: rendered.text });
  }

  async resumeAutomation(input: {
    workspaceId: string; conversationId: string; expectedRevision: number; actorUserId: string;
    commandId: string; action: "continue" | "end" | "start_flow"; executionId?: string; flowId?: string;
  }) {
    if (input.action === "continue") {
      if (!input.executionId) throw new AppError("Execução é obrigatória para continuar.", 400, "INBOX_EXECUTION_REQUIRED");
      await this.engine.resumeHandoff(input.workspaceId, input.executionId, input.actorUserId, input.commandId);
    } else if (input.action === "end") {
      if (input.executionId) await this.engine.cancel(input.workspaceId, input.executionId, input.actorUserId, input.commandId);
    } else {
      if (!input.flowId) throw new AppError("Fluxo é obrigatório.", 400, "INBOX_FLOW_REQUIRED");
      const context = await this.repository.publishedFlowContext(input.workspaceId, input.conversationId, input.flowId);
      const execution = await this.engine.start({ workspaceId: input.workspaceId, ...context,
        idempotencyKey: `inbox:${input.conversationId}:${input.commandId}`, isTest: false,
        initialState: { execution: { started_from_inbox: true } } });
      await this.repository.attachExecution(input.workspaceId, input.conversationId, execution.execution.id);
    }
    return this.repository.control({ workspaceId: input.workspaceId, conversationId: input.conversationId,
      expectedRevision: input.expectedRevision, actorUserId: input.actorUserId, commandId: `${input.commandId}:control`,
      automationStatus: input.action === "end" ? "none" : "active" });
  }

  quickReplies(workspaceId: string, includeArchived?: boolean) { return this.repository.quickReplies(workspaceId, includeArchived); }
  createQuickReply(input: Parameters<InboxRepository["createQuickReply"]>[0]) { return this.repository.createQuickReply(input); }
  updateQuickReply(input: Parameters<InboxRepository["updateQuickReply"]>[0]) { return this.repository.updateQuickReply(input); }

  commandId() { return randomUUID(); }
}
