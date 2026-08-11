import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";

import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";

export interface CheckoutRequest { workspaceId: string; priceExternalId: string; returnUrl: string; idempotencyKey: string; }
export interface CheckoutResult { externalSessionId: string; checkoutUrl: string; expiresAt: string; }
export interface BillingEvent {
  externalEventId: string; type: string; createdAt: string; workspaceId?: string; externalCustomerId?: string;
  externalSubscriptionId: string; externalPriceId: string; status: "trialing" | "active" | "past_due" | "cancelled" | "expired" | "paused";
  currentPeriodStart?: string; currentPeriodEnd?: string; trialEndsAt?: string; cancelAtPeriodEnd: boolean;
}
export interface BillingAdapter {
  readonly provider: string; readonly environment: "sandbox" | "production"; readonly configured: boolean;
  createCheckout(input: CheckoutRequest): Promise<CheckoutResult>;
  createPortal(input: { workspaceId: string; externalCustomerId: string; returnUrl: string }): Promise<{ url: string }>;
  verifyAndNormalize(rawBody: Buffer, signature: string | undefined): BillingEvent;
}

const eventSchema = z.object({
  id: z.string().min(1).max(200), type: z.string().min(1).max(100), createdAt: z.iso.datetime({ offset: true }),
  workspaceId: z.uuid().optional(), customerId: z.string().min(1).max(200).optional(), subscriptionId: z.string().min(1).max(200),
  priceId: z.string().min(1).max(200), status: z.enum(["trialing","active","past_due","cancelled","expired","paused"]),
  periodStart: z.iso.datetime({ offset: true }).optional(), periodEnd: z.iso.datetime({ offset: true }).optional(),
  trialEndsAt: z.iso.datetime({ offset: true }).optional(), cancelAtPeriodEnd: z.boolean().default(false),
}).strict();

function safeSignature(rawBody: Buffer, received: string | undefined) {
  if (!env.BILLING_WEBHOOK_SECRET || !received?.startsWith("sha256=")) return false;
  const actual = Buffer.from(received.slice(7), "hex");
  const expected = Buffer.from(createHmac("sha256", env.BILLING_WEBHOOK_SECRET).update(rawBody).digest("hex"), "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

class SandboxBillingAdapter implements BillingAdapter {
  readonly provider = "sandbox"; readonly environment = "sandbox" as const;
  readonly configured = Boolean(env.BILLING_WEBHOOK_SECRET && env.PUBLIC_BASE_URL);
  async createCheckout(input: CheckoutRequest) {
    if (!this.configured) throw new AppError("Billing sandbox não configurado.", 503, "BILLING_NOT_CONFIGURED");
    const externalSessionId = `sbx_checkout_${createHash("sha256").update(`${input.workspaceId}:${input.idempotencyKey}`).digest("hex").slice(0, 32)}`;
    return { externalSessionId, checkoutUrl: `${env.PUBLIC_BASE_URL!.replace(/\/$/, "")}/billing/sandbox/checkout/${externalSessionId}`,
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString() };
  }
  async createPortal(input: { workspaceId: string; externalCustomerId: string; returnUrl: string }) {
    return { url: `${input.returnUrl}${input.returnUrl.includes("?") ? "&" : "?"}sandbox_portal=1` };
  }
  verifyAndNormalize(rawBody: Buffer, signature: string | undefined): BillingEvent {
    if (!safeSignature(rawBody, signature)) throw new AppError("Assinatura de billing inválida.", 401, "BILLING_SIGNATURE_INVALID");
    let parsed: unknown; try { parsed = JSON.parse(rawBody.toString("utf8")); }
    catch { throw new AppError("Payload de billing inválido.", 400, "BILLING_PAYLOAD_INVALID"); }
    const event = eventSchema.parse(parsed);
    return { externalEventId: event.id, type: event.type, createdAt: event.createdAt, workspaceId: event.workspaceId,
      externalCustomerId: event.customerId, externalSubscriptionId: event.subscriptionId, externalPriceId: event.priceId,
      status: event.status, currentPeriodStart: event.periodStart, currentPeriodEnd: event.periodEnd,
      trialEndsAt: event.trialEndsAt, cancelAtPeriodEnd: event.cancelAtPeriodEnd };
  }
}

class DisabledBillingAdapter implements BillingAdapter {
  readonly provider = "disabled"; readonly environment = "sandbox" as const; readonly configured = false;
  async createCheckout(): Promise<CheckoutResult> { throw new AppError("Billing aguarda configuração comercial.", 503, "BILLING_NOT_CONFIGURED"); }
  async createPortal(): Promise<{ url: string }> { throw new AppError("Billing aguarda configuração comercial.", 503, "BILLING_NOT_CONFIGURED"); }
  verifyAndNormalize(): BillingEvent { throw new AppError("Billing não configurado.", 503, "BILLING_NOT_CONFIGURED"); }
}

export function createBillingAdapter(): BillingAdapter {
  return env.BILLING_PROVIDER === "sandbox" ? new SandboxBillingAdapter() : new DisabledBillingAdapter();
}
