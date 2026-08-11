import { FlowRuntime, type RuntimeWebhookExecutor, type StartExecutionInput } from "../flow/runtime.js";
import { AppError } from "../lib/app-error.js";
import type { FlowRuntimeRepository } from "../repositories/flow-runtime.repository.js";

export class FlowEngineService {
  readonly runtime: FlowRuntime;

  constructor(private readonly repository: FlowRuntimeRepository, webhookExecutor?: RuntimeWebhookExecutor) {
    this.runtime = new FlowRuntime(repository, undefined, webhookExecutor);
  }

  start(input: StartExecutionInput) {
    return this.runtime.start(input);
  }

  listTestRecipients(workspaceId: string) {
    return this.repository.listTestRecipients(workspaceId);
  }

  authorizeTestRecipient(input: Parameters<FlowRuntimeRepository["authorizeTestRecipient"]>[0]) {
    return this.repository.authorizeTestRecipient(input);
  }

  revokeTestRecipient(input: Parameters<FlowRuntimeRepository["revokeTestRecipient"]>[0]) {
    return this.repository.revokeTestRecipient(input);
  }

  async startControlledTest(input: {
    workspaceId: string;
    flowId: string;
    recipientId: string;
    idempotencyKey: string;
    initialState?: Record<string, unknown>;
  }) {
    const context = await this.repository.controlledTestContext(input.workspaceId, input.flowId, input.recipientId);
    return this.runtime.start({
      workspaceId: input.workspaceId,
      ...context,
      idempotencyKey: `controlled-test:${input.recipientId}:${input.idempotencyKey}`,
      initialState: input.initialState ?? {},
      isTest: true,
    });
  }

  resume(executionId: string, operationKey?: string) {
    return this.runtime.run(executionId, operationKey);
  }

  async acceptTestInput(executionId: string, sourceEventId: string, value: unknown) {
    const bundle = await this.repository.load(executionId);
    if (!bundle.execution.is_test) {
      throw new AppError("Input manual é permitido somente em execução de teste.", 403, "FLOW_TEST_INPUT_ONLY");
    }
    return this.runtime.acceptInput({ executionId, sourceEventId, value });
  }

  async listEvents(workspaceId: string, executionId: string) {
    const bundle = await this.repository.load(executionId);
    if (bundle.execution.workspace_id !== workspaceId) {
      throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND");
    }
    return this.repository.listEvents(workspaceId, executionId);
  }

  async resumeHandoff(workspaceId: string, executionId: string, actorUserId: string, commandId: string) {
    const bundle = await this.repository.load(executionId);
    if (bundle.execution.workspace_id !== workspaceId) {
      throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND");
    }
    return this.runtime.resumeHandoff(executionId, actorUserId, commandId);
  }

  async cancel(workspaceId: string, executionId: string, actorUserId: string, commandId: string) {
    const bundle = await this.repository.load(executionId);
    if (bundle.execution.workspace_id !== workspaceId) {
      throw new AppError("Execução não encontrada", 404, "FLOW_EXECUTION_NOT_FOUND");
    }
    return this.runtime.cancel(executionId, actorUserId, commandId);
  }
}
