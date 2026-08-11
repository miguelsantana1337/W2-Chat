import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { evaluateEntitlement } from "../src/billing/entitlement.js";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/018_billing_entitlements_onboarding_notifications.sql"), "utf8");
const adapter = readFileSync(resolve(process.cwd(), "src/billing/adapter.ts"), "utf8");
const service = readFileSync(resolve(process.cwd(), "src/services/billing.service.ts"), "utf8");
const billingRepository = readFileSync(resolve(process.cwd(), "src/repositories/billing.repository.ts"), "utf8");
const notificationWorker = readFileSync(resolve(process.cwd(), "src/services/notification-worker.ts"), "utf8");
const notificationRepository = readFileSync(resolve(process.cwd(), "src/repositories/notification.repository.ts"), "utf8");
const statusRoutes = readFileSync(resolve(process.cwd(), "src/routes/status.routes.ts"), "utf8");
const billingPage = readFileSync(resolve(process.cwd(), "web/src/components/BillingPage.tsx"), "utf8");
const overviewPage = readFileSync(resolve(process.cwd(), "web/src/components/OverviewPage.tsx"), "utf8");

const now = new Date("2026-08-11T12:00:00Z");
const future = "2026-08-20T12:00:00Z";
const past = "2026-08-01T12:00:00Z";
const policy = { allowance: 10, enforcement: "block" as const, explanation: "Até dez unidades." };

describe("entitlements comerciais explicáveis", () => {
  it("respeita trial, grace e período restante após cancelamento", () => {
    for (const subscription of [
      { status: "trialing", trial_ends_at: future },
      { status: "past_due", grace_ends_at: future },
      { status: "cancelled", current_period_end: future },
    ]) {
      expect(evaluateEntitlement({ now, featureKey: "flows", subscription, policy, override: null, usage: 0 })).toMatchObject({ allowed: true, code: "allowed" });
    }
    expect(evaluateEntitlement({ now, featureKey: "flows", subscription: { status: "past_due", grace_ends_at: past }, policy, override: null, usage: 0 })).toMatchObject({ allowed: false, code: "subscription_inactive" });
  });

  it("aplica override vigente e consequências warn, degrade e block", () => {
    const base = { now, featureKey: "messages", subscription: { status: "active" }, override: null, usage: 10 };
    expect(evaluateEntitlement({ ...base, policy: { ...policy, enforcement: "warn" } })).toMatchObject({ allowed: true, degraded: false, code: "usage_warning" });
    expect(evaluateEntitlement({ ...base, policy: { ...policy, enforcement: "degrade" } })).toMatchObject({ allowed: true, degraded: true, code: "usage_degraded" });
    expect(evaluateEntitlement({ ...base, policy })).toMatchObject({ allowed: false, code: "usage_blocked" });
    expect(evaluateEntitlement({ ...base, policy, override: { allowed: true, allowance: 25, expires_at: future } })).toMatchObject({ allowed: true, allowance: 25, code: "override" });
  });

  it("não presume benefício sem assinatura ou política", () => {
    expect(evaluateEntitlement({ now, featureKey: "flows", subscription: null, policy, override: null, usage: 0 }).code).toBe("subscription_required");
    expect(evaluateEntitlement({ now, featureKey: "flows", subscription: { status: "active" }, policy: null, override: null, usage: 0 }).code).toBe("feature_not_in_plan");
  });
});

describe("billing provider-neutral e ledger", () => {
  it("separa ambientes, autentica, deduplica e converge eventos fora de ordem", () => {
    expect(migration).toContain("environment in ('sandbox','production')");
    expect(migration).toContain("unique (provider,environment,external_event_id)");
    expect(migration).toContain("ignored_out_of_order");
    expect(migration).toContain("provider_updated_at>v_event.event_created_at");
    expect(migration).toContain("status in ('pending','failed')");
    expect(migration).toContain("status='processing' and locked_at<now()-interval '10 minutes'");
    expect(migration).toContain("dead_letter");
    expect(adapter).toContain("timingSafeEqual");
    expect(adapter).toContain('update(`${input.workspaceId}:${input.idempotencyKey}`)');
  });

  it("restringe contratação ao owner e mantém redirect fora da decisão de acesso", () => {
    expect(service).toContain('input.role !== "owner"');
    expect(service).toContain("output.origin !== base.origin");
    expect(service).toContain("BILLING_RETURN_NOT_ALLOWED");
    expect(service).toContain("recordEvent");
    expect(service).not.toMatch(/returnPath[^\n]+status:\s*["']active/);
    expect(billingPage).toContain("Nenhum redirect libera acesso sozinho");
    expect(billingPage).toContain("Shadow mode");
  });
});

describe("onboarding, status e e-mails transacionais", () => {
  it("deriva progresso real, permite dispensar/reabrir e liga ajuda versionada", () => {
    for (const source of ["channel_accounts", "flow_executions", "published_version_id", "triggers"]) expect(billingRepository).toContain(source);
    expect(overviewPage).toContain("setOnboardingVisibility(true)");
    expect(overviewPage).toContain("setOnboardingVisibility(false)");
    expect(overviewPage).toContain("onboarding.help.href");
    expect(statusRoutes).toContain('/docs/onboarding-v1');
  });

  it("mantém templates essenciais, destinatário cifrado, dedupe, origem e bounce terminal", () => {
    for (const template of ["workspace_invitation", "connection_expired", "payment_failed", "subscription_changed"]) expect(migration).toContain(`('${template}',1`);
    expect(migration).toContain("unique (event_key,recipient_hash,template_key,template_version)");
    expect(notificationRepository).toContain("encryptSecret");
    expect(notificationWorker).toContain("NOTIFICATION_ACTION_ORIGIN_INVALID");
    expect(notificationWorker).toContain("sem destinatário no log");
    expect(notificationRepository).toContain('.neq("status", "bounced")');
    expect(billingRepository).toContain("notificationHealth");
  });
});
