import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

import { AnalyticsService } from "../src/services/analytics.service.js";

const migration = readFileSync(resolve(process.cwd(), "supabase/migrations/017_analytics_usage_alerts.sql"), "utf8");
const worker = readFileSync(resolve(process.cwd(), "src/services/analytics-worker.ts"), "utf8");
const routes = readFileSync(resolve(process.cwd(), "src/routes/analytics.routes.ts"), "utf8");
const platform = readFileSync(resolve(process.cwd(), "src/repositories/platform.repository.ts"), "utf8");
const page = readFileSync(resolve(process.cwd(), "web/src/components/AnalyticsPage.tsx"), "utf8");
const runbooks = readFileSync(resolve(process.cwd(), "src/operations/runbooks.ts"), "utf8");

const filters = { from: "2026-08-01", to: "2026-08-11" };
const definitions = [{ metric_key: "executions_started", label: "Iniciadas", description: "Fonte", version: 1, unit: "execution", dedupe_rule: "id" }];

describe("analytics versionado", () => {
  it("suprime segmento pequeno e não mistura versões silenciosamente", async () => {
    const repository = { metricDefinitions: vi.fn().mockResolvedValue(definitions), funnel: vi.fn().mockResolvedValue({
      rows: [
        { metric_key: "executions_started", value: 2, flow_id: "flow-a", flow_version_id: "v1", timezone: "America/Sao_Paulo", rebuilt_at: "2026-08-11T12:00:00Z" },
        { metric_key: "executions_started", value: 2, flow_id: "flow-a", flow_version_id: "v2", timezone: "America/Sao_Paulo", rebuilt_at: "2026-08-11T12:01:00Z" },
      ], reconciliation: { divergent: false },
    }) };
    const result = await new AnalyticsService(repository as never).dashboard("workspace-a", filters);
    expect(result.suppressed).toBe(true);
    expect(result.series).toEqual([]);
    expect(result.metrics[0]?.value).toBeNull();
    expect(result.mixedVersions).toEqual([{ flowId: "flow-a", versions: ["v1", "v2"] }]);
    expect(result.timezone).toBe("America/Sao_Paulo");
  });

  it("deriva agregados em job, reconcilia e exclui testes sem bloquear conversa", () => {
    expect(migration).toContain("create table analytics_metric_definitions");
    expect(migration).toContain("create table analytics_daily_metrics");
    expect(migration).toContain("not execution.is_test");
    expect(migration).toContain("analytics_reconciliation_runs");
    expect(migration).toContain("delete from analytics_daily_metrics");
    expect(migration).not.toMatch(/create trigger[^;]+on flow_executions/is);
    expect(worker).toContain("rebuild_analytics_window");
    expect(worker).toContain("evaluate_operational_alerts");
  });

  it("mede unidades lógicas com versão, dedupe e peso de custo configurável", () => {
    expect(migration).toContain("create table usage_meter_definitions");
    expect(migration).toContain("create table usage_ledger");
    expect(migration).toContain("unique (workspace_id,meter_key,meter_version,logical_unit_key)");
    expect(migration).toContain("estimated_cost_micros");
    expect(migration).toContain("on conflict do nothing");
    expect(platform).toContain("meteredUnits");
    expect(platform).toContain("estimatedCostMicros");
  });
});

describe("saúde e alertas", () => {
  it("cobre seis alertas com owner, janela, limiar, dedupe e runbook", () => {
    for (const key of ["queue_lag", "dead_letter", "delivery_failure_rate", "token_invalid", "webhook_degraded", "usage_anomaly"]) {
      expect(migration).toContain(`('${key}',1`);
      expect(runbooks).toContain(`${key}:`);
    }
    expect(migration).toContain("unique (workspace_id,rule_key,dedupe_key)");
    expect(migration).toContain("occurrence_count");
    expect(routes).toContain('/alerts/:id/transition');
    expect(routes).toContain('requireWorkspacePermission("operations.replay")');
  });

  it("dashboard expõe filtros, definição, timezone, atraso, versão, proteção e reconciliação", () => {
    for (const text of ["Campanha (UUID)", "Fluxo (UUID)", "Versão (UUID)", "Segmento protegido", "Timezone:", "Reconciliação:", "peso de custo não calibrado"]) {
      expect(page).toContain(text);
    }
    expect(page).toContain("analytics/runbooks/");
    expect(page).toContain("transitionOperationalAlert");
  });
});
