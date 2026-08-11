import { AppError } from "../lib/app-error.js";
import type { FlowRuntimeRepository } from "../repositories/flow-runtime.repository.js";
import type { OutboundCommandRecord } from "../types/domain.js";

export type ChannelPolicyDecisionCode = "allowed" | "blocked" | "human_only" | "requires_reauth";

export interface ChannelPolicyDecision {
  decision: ChannelPolicyDecisionCode;
  reason: string;
  ruleVersion: string;
}

export class ChannelPolicyService {
  constructor(private readonly repository: FlowRuntimeRepository) {}

  async assertAutomationAllowed(command: OutboundCommandRecord) {
    const decision = await this.repository.evaluateChannelPolicy(command);
    if (decision.decision === "allowed") return decision;
    const code = decision.decision === "requires_reauth" ? "CHANNEL_REAUTH_REQUIRED"
      : decision.decision === "human_only" ? "CHANNEL_HUMAN_ONLY" : "CHANNEL_POLICY_BLOCKED";
    throw new AppError(
      "Envio bloqueado pela política do canal.",
      409,
      code,
      { reason: decision.reason, ruleVersion: decision.ruleVersion },
    );
  }
}
