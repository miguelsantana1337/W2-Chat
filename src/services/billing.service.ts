import { randomUUID } from "node:crypto";

import type { BillingAdapter } from "../billing/adapter.js";
import { evaluateEntitlement } from "../billing/entitlement.js";
import { env } from "../config/env.js";
import { featureFlags } from "../config/runtime-feature-flags.js";
import { AppError } from "../lib/app-error.js";
import type { BillingRepository } from "../repositories/billing.repository.js";

function trustedReturnUrl(returnPath: string) {
  if (!env.PUBLIC_BASE_URL) throw new AppError("Origem pública não configurada.", 503, "PUBLIC_ORIGIN_REQUIRED");
  if (!returnPath.startsWith("/") || returnPath.startsWith("//") || returnPath.includes("\\")) throw new AppError("Retorno não permitido.", 400, "BILLING_RETURN_NOT_ALLOWED");
  const base = new URL(env.PUBLIC_BASE_URL); const output = new URL(returnPath, base);
  if (output.origin !== base.origin) throw new AppError("Retorno não permitido.", 400, "BILLING_RETURN_NOT_ALLOWED");
  return output.toString();
}

export class BillingService {
  constructor(private readonly repository: BillingRepository, private readonly adapter: BillingAdapter) {}

  async catalog() { return { configured: this.adapter.configured, provider: this.adapter.provider, environment: this.adapter.environment,
    prices: await this.repository.catalog(this.adapter.provider, this.adapter.environment) }; }

  async checkout(input: { workspaceId: string; actorUserId: string; role: string; priceId: string; returnPath: string; idempotencyKey?: string }) {
    if (input.role !== "owner") throw new AppError("Somente o owner pode contratar.", 403, "BILLING_OWNER_REQUIRED");
    if (!this.adapter.configured) throw new AppError("Billing aguarda configuração comercial.", 503, "BILLING_NOT_CONFIGURED");
    const price = await this.repository.price(input.priceId, this.adapter.provider, this.adapter.environment);
    const returnUrl = trustedReturnUrl(input.returnPath); const idempotencyKey = input.idempotencyKey ?? randomUUID();
    const draft = await this.repository.createCheckout({ workspaceId: input.workspaceId, actorUserId: input.actorUserId,
      priceId: input.priceId, idempotencyKey, returnUrl, adapter: this.adapter });
    if (draft.status === "open" && draft.expires_at && new Date(draft.expires_at) > new Date()) return draft;
    if (draft.status === "open") {
      await this.repository.expireCheckout(draft.id);
      throw new AppError("O checkout expirou; inicie uma nova ação.", 409, "BILLING_CHECKOUT_RETRY_REQUIRED");
    }
    if (draft.status === "completed") return draft;
    if (draft.status !== "creating") throw new AppError("A tentativa anterior não pode ser reaberta; inicie uma nova ação.", 409, "BILLING_CHECKOUT_RETRY_REQUIRED");
    const result = await this.adapter.createCheckout({ workspaceId: input.workspaceId, priceExternalId: price.external_price_id, returnUrl, idempotencyKey });
    return this.repository.openCheckout(draft.id, result);
  }

  async status(workspaceId: string) {
    const [current, notificationHealth] = await Promise.all([this.repository.current(workspaceId), this.repository.notificationHealth(workspaceId)]); const subscription = current.subscription;
    const plan = subscription ? this.repository.related<Record<string, unknown>>(subscription.billing_plans) : null;
    const policies = plan ? await this.repository.policies(plan.id as string) : [];
    const periodFrom = subscription?.current_period_start ?? new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
    const periodTo = subscription?.current_period_end ?? new Date(new Date().getFullYear(), new Date().getMonth() + 1, 1).toISOString();
    const decisions = [];
    for (const policy of policies) {
      const override = current.overrides.find((item) => item.feature_key === policy.feature_key) ?? null;
      const usage = await this.repository.usage(workspaceId, policy.meter_key as string | null, periodFrom, periodTo);
      const featureKey = String(policy.feature_key);
      decisions.push({ featureKey, enforcementActive: featureFlags.isEnabled("billingEnforcement", workspaceId),
        ...evaluateEntitlement({ now: new Date(), featureKey, subscription, policy: policy as never, override, usage }) });
    }
    return { configured: this.adapter.configured, provider: this.adapter.provider, environment: this.adapter.environment,
      subscription, entitlements: decisions, notificationHealth, enforcementActive: featureFlags.isEnabled("billingEnforcement", workspaceId) };
  }

  async portal(input: { workspaceId: string; role: string; returnPath: string }) {
    if (input.role !== "owner") throw new AppError("Somente o owner pode administrar cobrança.", 403, "BILLING_OWNER_REQUIRED");
    const current = await this.repository.current(input.workspaceId);
    const customer = current.subscription ? this.repository.related<{ external_customer_id: string }>(current.subscription.billing_customers) : null;
    if (!customer) throw new AppError("Cliente de billing não encontrado.", 404, "BILLING_CUSTOMER_NOT_FOUND");
    return this.adapter.createPortal({ workspaceId: input.workspaceId, externalCustomerId: customer.external_customer_id, returnUrl: trustedReturnUrl(input.returnPath) });
  }

  receive(rawBody: Buffer, signature: string | undefined) {
    const event = this.adapter.verifyAndNormalize(rawBody, signature);
    return this.repository.recordEvent(this.adapter, event, signature ?? "");
  }
  async completeSandbox(input: { workspaceId: string; actorUserId: string; role: string; checkoutId: string }) {
    if (this.adapter.provider !== "sandbox" || this.adapter.environment !== "sandbox") throw new AppError("Simulação disponível somente no sandbox.", 404, "BILLING_SANDBOX_ONLY");
    if (input.role !== "owner") throw new AppError("Somente o owner pode confirmar o sandbox.", 403, "BILLING_OWNER_REQUIRED");
    const checkout = await this.repository.checkoutById(input.workspaceId, input.checkoutId);
    if (checkout.status === "completed") return { duplicate: true };
    if (checkout.status !== "open" || new Date(checkout.expires_at) <= new Date()) throw new AppError("Checkout expirado.", 409, "BILLING_CHECKOUT_EXPIRED");
    const price = this.repository.related<{ external_price_id: string; interval: "month" | "year" }>(checkout.billing_prices);
    if (!price) throw new AppError("Preço do checkout não encontrado.", 409, "BILLING_PRICE_NOT_FOUND");
    const now = new Date(); const end = new Date(now); end.setUTCMonth(end.getUTCMonth() + (price.interval === "year" ? 12 : 1));
    const event = { externalEventId: `sandbox:${checkout.id}`, type: "subscription.activated", createdAt: now.toISOString(),
      workspaceId: input.workspaceId, externalCustomerId: `sbx_customer_${input.workspaceId}`,
      externalSubscriptionId: `sbx_subscription_${checkout.id}`, externalPriceId: price.external_price_id,
      status: "active" as const, currentPeriodStart: now.toISOString(), currentPeriodEnd: end.toISOString(), cancelAtPeriodEnd: false };
    const recorded = await this.repository.recordEvent(this.adapter, event, `sandbox-user:${input.actorUserId}`);
    await this.repository.completeCheckout(checkout.id); return recorded;
  }
  onboarding(workspaceId: string) { return this.repository.onboarding(workspaceId); }
  setOnboardingVisibility(workspaceId: string, actorUserId: string, dismissed: boolean) { return this.repository.setOnboardingVisibility(workspaceId, actorUserId, dismissed); }
  adapterStatus() { return { provider: this.adapter.provider, environment: this.adapter.environment, configured: this.adapter.configured }; }
}
