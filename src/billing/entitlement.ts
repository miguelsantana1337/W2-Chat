export interface EntitlementInput {
  now: Date; featureKey: string;
  subscription: null | { status: string; current_period_end?: string | null; trial_ends_at?: string | null; grace_ends_at?: string | null };
  policy: null | { allowance: number | null; enforcement: "warn" | "degrade" | "block"; explanation: string };
  override: null | { allowed: boolean; allowance: number | null; expires_at: string; revoked_at?: string | null };
  usage: number;
}

export interface EntitlementDecision { allowed: boolean; degraded: boolean; code: string; allowance: number | null; usage: number; explanation: string; }

export function evaluateEntitlement(input: EntitlementInput): EntitlementDecision {
  const activeOverride = input.override && !input.override.revoked_at && new Date(input.override.expires_at) > input.now;
  if (activeOverride) return { allowed: input.override!.allowed, degraded: false, code: "override",
    allowance: input.override!.allowance, usage: input.usage, explanation: "Override temporário e auditado." };
  if (!input.subscription) return { allowed: false, degraded: false, code: "subscription_required", allowance: null, usage: input.usage, explanation: "Assinatura necessária." };
  const subscription = input.subscription;
  const dateActive = (value?: string | null) => Boolean(value && new Date(value) > input.now);
  const financiallyActive = subscription.status === "active"
    || (subscription.status === "trialing" && dateActive(subscription.trial_ends_at))
    || (subscription.status === "past_due" && dateActive(subscription.grace_ends_at))
    || (subscription.status === "cancelled" && dateActive(subscription.current_period_end));
  if (!financiallyActive) return { allowed: false, degraded: false, code: "subscription_inactive", allowance: null, usage: input.usage, explanation: "Assinatura sem período de acesso vigente." };
  if (!input.policy) return { allowed: false, degraded: false, code: "feature_not_in_plan", allowance: null, usage: input.usage, explanation: "Recurso não configurado no plano." };
  if (input.policy.allowance === null || input.usage < input.policy.allowance) return { allowed: true, degraded: false, code: "allowed", allowance: input.policy.allowance, usage: input.usage, explanation: input.policy.explanation };
  if (input.policy.enforcement === "warn") return { allowed: true, degraded: false, code: "usage_warning", allowance: input.policy.allowance, usage: input.usage, explanation: input.policy.explanation };
  if (input.policy.enforcement === "degrade") return { allowed: true, degraded: true, code: "usage_degraded", allowance: input.policy.allowance, usage: input.usage, explanation: input.policy.explanation };
  return { allowed: false, degraded: false, code: "usage_blocked", allowance: input.policy.allowance, usage: input.usage, explanation: input.policy.explanation };
}
