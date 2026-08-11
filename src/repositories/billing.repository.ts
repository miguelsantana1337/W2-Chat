import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { BillingAdapter, BillingEvent } from "../billing/adapter.js";
import { AppError } from "../lib/app-error.js";

function relation<T>(value: T | T[] | null): T | null { return Array.isArray(value) ? value[0] ?? null : value; }

export class BillingRepository {
  constructor(private readonly db: SupabaseClient) {}

  async catalog(provider: string, environment: string) {
    const { data, error } = await this.db.from("billing_prices")
      .select("id,provider,environment,external_price_id,currency,amount_minor,interval,billing_plans!inner(id,plan_key,name,description,trial_days,grace_days,active)")
      .eq("provider", provider).eq("environment", environment).eq("active", true).eq("billing_plans.active", true).order("created_at");
    if (error) throw new AppError("Falha ao carregar catálogo", 500, "BILLING_CATALOG_ERROR", error);
    return data ?? [];
  }

  async price(priceId: string, provider: string, environment: string) {
    const { data, error } = await this.db.from("billing_prices").select("*,billing_plans!inner(*)")
      .eq("id", priceId).eq("provider", provider).eq("environment", environment).eq("active", true).maybeSingle();
    if (error || !data) throw new AppError("Preço não disponível neste ambiente.", 404, "BILLING_PRICE_NOT_FOUND", error);
    return data;
  }

  async current(workspaceId: string) {
    const [subscription, overrides] = await Promise.all([
      this.db.from("billing_subscriptions").select("*,billing_plans(*),billing_prices(id,currency,interval,external_price_id),billing_customers(external_customer_id)")
        .eq("workspace_id", workspaceId).maybeSingle(),
      this.db.from("workspace_entitlement_overrides").select("*").eq("workspace_id", workspaceId).is("revoked_at", null)
        .gt("expires_at", new Date().toISOString()).order("created_at", { ascending: false }),
    ]);
    if (subscription.error || overrides.error) throw new AppError("Falha ao carregar assinatura", 500, "BILLING_STATUS_ERROR", subscription.error ?? overrides.error);
    return { subscription: subscription.data, overrides: overrides.data ?? [] };
  }

  async policies(planId: string) {
    const { data, error } = await this.db.from("entitlement_policy_versions").select("*").eq("plan_id", planId)
      .lte("effective_at", new Date().toISOString()).order("version", { ascending: false });
    if (error) throw new AppError("Falha ao carregar entitlements", 500, "ENTITLEMENT_POLICY_ERROR", error);
    const latest = new Map<string, Record<string, unknown>>();
    for (const policy of data ?? []) if (!latest.has(policy.feature_key)) latest.set(policy.feature_key, policy);
    return [...latest.values()];
  }

  async usage(workspaceId: string, meterKey: string | null, from: string, to: string) {
    if (!meterKey) return 0;
    const { data, error } = await this.db.from("usage_ledger").select("quantity").eq("workspace_id", workspaceId)
      .eq("meter_key", meterKey).gte("occurred_at", from).lt("occurred_at", to);
    if (error) throw new AppError("Falha ao medir entitlement", 500, "ENTITLEMENT_USAGE_ERROR", error);
    return (data ?? []).reduce((total, item) => total + Number(item.quantity), 0);
  }

  async notificationHealth(workspaceId: string) {
    const { data, error } = await this.db.from("transactional_notification_outbox").select("status")
      .eq("workspace_id", workspaceId);
    if (error) throw new AppError("Falha ao carregar saúde transacional", 500, "NOTIFICATION_HEALTH_ERROR", error);
    return (data ?? []).reduce((summary, item) => {
      summary.total += 1;
      if (item.status === "pending" || item.status === "processing") summary.pending += 1;
      if (item.status === "failed" || item.status === "dead_letter") summary.failed += 1;
      if (item.status === "bounced") summary.bounced += 1;
      return summary;
    }, { total: 0, pending: 0, failed: 0, bounced: 0 });
  }

  async findCheckout(workspaceId: string, idempotencyKey: string) {
    const { data, error } = await this.db.from("billing_checkout_sessions").select("*").eq("workspace_id", workspaceId).eq("idempotency_key", idempotencyKey).maybeSingle();
    if (error) throw new AppError("Falha ao consultar checkout", 500, "BILLING_CHECKOUT_ERROR", error); return data;
  }

  async createCheckout(input: { workspaceId: string; actorUserId: string; priceId: string; idempotencyKey: string; returnUrl: string; adapter: BillingAdapter }) {
    const existing = await this.findCheckout(input.workspaceId, input.idempotencyKey);
    if (existing) return existing;
    const { data: draft, error } = await this.db.from("billing_checkout_sessions").upsert({ workspace_id: input.workspaceId,
      requested_by: input.actorUserId, price_id: input.priceId, idempotency_key: input.idempotencyKey,
      provider: input.adapter.provider, environment: input.adapter.environment, return_url: input.returnUrl,
    }, { onConflict: "workspace_id,idempotency_key", ignoreDuplicates: true }).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao iniciar checkout", 500, "BILLING_CHECKOUT_ERROR", error);
    const session = draft ?? await this.findCheckout(input.workspaceId, input.idempotencyKey);
    if (!session) throw new AppError("Checkout indisponível", 500, "BILLING_CHECKOUT_ERROR");
    return session;
  }

  async openCheckout(id: string, result: { externalSessionId: string; checkoutUrl: string; expiresAt: string }) {
    const { data, error } = await this.db.from("billing_checkout_sessions").update({ external_session_id: result.externalSessionId,
      checkout_url: result.checkoutUrl, expires_at: result.expiresAt, status: "open" }).eq("id", id).eq("status", "creating").select("*").maybeSingle();
    if (error || !data) throw new AppError("Falha ao abrir checkout", 500, "BILLING_CHECKOUT_ERROR", error); return data;
  }

  async expireCheckout(id: string) {
    const { error } = await this.db.from("billing_checkout_sessions").update({ status: "expired" }).eq("id", id).eq("status", "open");
    if (error) throw new AppError("Falha ao expirar checkout", 500, "BILLING_CHECKOUT_ERROR", error);
  }

  async checkoutById(workspaceId: string, id: string) {
    const { data, error } = await this.db.from("billing_checkout_sessions")
      .select("*,billing_prices(*,billing_plans(*))").eq("workspace_id", workspaceId).eq("id", id).maybeSingle();
    if (error || !data) throw new AppError("Checkout não encontrado", 404, "BILLING_CHECKOUT_NOT_FOUND", error); return data;
  }

  async completeCheckout(id: string) {
    const { error } = await this.db.from("billing_checkout_sessions").update({ status: "completed" }).eq("id", id).eq("status", "open");
    if (error) throw new AppError("Falha ao concluir checkout sandbox", 500, "BILLING_CHECKOUT_ERROR", error);
  }

  async recordEvent(adapter: BillingAdapter, event: BillingEvent, signature: string) {
    const summary = { hasCustomer: Boolean(event.externalCustomerId), hasPeriod: Boolean(event.currentPeriodStart || event.currentPeriodEnd), cancelAtPeriodEnd: event.cancelAtPeriodEnd };
    const { data, error } = await this.db.from("billing_webhook_events").upsert({ provider: adapter.provider, environment: adapter.environment,
      external_event_id: event.externalEventId, event_type: event.type, event_created_at: event.createdAt,
      workspace_id: event.workspaceId ?? null, external_customer_id: event.externalCustomerId ?? null,
      external_subscription_id: event.externalSubscriptionId, external_price_id: event.externalPriceId,
      subscription_status: event.status, current_period_start: event.currentPeriodStart ?? null,
      current_period_end: event.currentPeriodEnd ?? null, trial_ends_at: event.trialEndsAt ?? null,
      cancel_at_period_end: event.cancelAtPeriodEnd, payload_summary: summary,
      signature_fingerprint: createHash("sha256").update(signature).digest("hex").slice(0, 24),
    }, { onConflict: "provider,environment,external_event_id", ignoreDuplicates: true }).select("*").maybeSingle();
    if (error) throw new AppError("Falha ao persistir webhook de billing", 500, "BILLING_EVENT_ERROR", error);
    if (data) return { event: data, duplicate: false };
    const existing = await this.db.from("billing_webhook_events").select("*").eq("provider", adapter.provider)
      .eq("environment", adapter.environment).eq("external_event_id", event.externalEventId).single();
    if (existing.error) throw new AppError("Falha ao recuperar webhook de billing", 500, "BILLING_EVENT_ERROR", existing.error);
    return { event: existing.data, duplicate: true };
  }

  async onboarding(workspaceId: string) {
    const [preference, channel, flow, test, published, activeTrigger] = await Promise.all([
      this.db.from("onboarding_preferences").select("*").eq("workspace_id", workspaceId).maybeSingle(),
      this.db.from("channel_accounts").select("id").eq("workspace_id", workspaceId).eq("connection_status", "active").limit(1).maybeSingle(),
      this.db.from("flows").select("id").eq("workspace_id", workspaceId).limit(1).maybeSingle(),
      this.db.from("flow_executions").select("id").eq("workspace_id", workspaceId).eq("is_test", true).limit(1).maybeSingle(),
      this.db.from("flows").select("id").eq("workspace_id", workspaceId).not("published_version_id", "is", null).limit(1).maybeSingle(),
      this.db.from("triggers").select("id").eq("workspace_id", workspaceId).eq("is_active", true).limit(1).maybeSingle(),
    ]);
    const failure = [preference,channel,flow,test,published,activeTrigger].find((item) => item.error);
    if (failure?.error) throw new AppError("Falha ao calcular onboarding", 500, "ONBOARDING_ERROR", failure.error);
    const steps = [
      { key: "workspace", label: "Workspace criado", complete: true, href: "/" },
      { key: "connection", label: "Instagram conectado", complete: Boolean(channel.data), href: "/#settings" },
      { key: "draft", label: "Template ou fluxo criado", complete: Boolean(flow.data), href: "/#flows" },
      { key: "controlled_test", label: "Teste controlado executado", complete: Boolean(test.data), href: "/#flows" },
      { key: "publication", label: "Fluxo publicado", complete: Boolean(published.data), href: "/#flows" },
      { key: "activation", label: "Campanha ativada", complete: Boolean(activeTrigger.data), href: "/#automation" },
    ];
    return { steps, completed: steps.every((step) => step.complete),
      help: { version: 1, href: "/status/docs/onboarding-v1", policy: "server-derived" },
      dismissed: Boolean(preference.data?.dismissed_at && (!preference.data.reopened_at || preference.data.reopened_at < preference.data.dismissed_at)) };
  }

  async setOnboardingVisibility(workspaceId: string, actorUserId: string, dismissed: boolean) {
    const now = new Date().toISOString();
    const { error } = await this.db.from("onboarding_preferences").upsert({ workspace_id: workspaceId,
      ...(dismissed ? { dismissed_at: now, dismissed_by: actorUserId } : { reopened_at: now }) }, { onConflict: "workspace_id" });
    if (error) throw new AppError("Falha ao atualizar onboarding", 500, "ONBOARDING_ERROR", error);
  }

  database() { return this.db; }
  related<T>(value: T | T[] | null) { return relation(value); }
}
