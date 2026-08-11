import { AppError } from "../lib/app-error.js";
import type { AnalyticsFilters, AnalyticsRepository } from "../repositories/analytics.repository.js";

const SMALL_SEGMENT_THRESHOLD = 5;

export class AnalyticsService {
  constructor(private readonly repository: AnalyticsRepository) {}

  async dashboard(workspaceId: string, filters: AnalyticsFilters) {
    const [{ rows, reconciliation }, definitions] = await Promise.all([
      this.repository.funnel(workspaceId, filters), this.repository.metricDefinitions(),
    ]);
    const totals = new Map<string, number>();
    const versions = new Map<string, Set<string>>();
    for (const row of rows) {
      totals.set(row.metric_key, (totals.get(row.metric_key) ?? 0) + Number(row.value));
      if (row.flow_id && row.flow_version_id) {
        const group = versions.get(row.flow_id) ?? new Set<string>(); group.add(row.flow_version_id); versions.set(row.flow_id, group);
      }
    }
    const population = totals.get("executions_started") ?? totals.get("campaign_enrollments") ?? 0;
    const suppressed = population > 0 && population < SMALL_SEGMENT_THRESHOLD;
    const definitionByKey = new Map(definitions.map((item) => [item.metric_key, item]));
    return {
      period: filters, suppressed, suppressionThreshold: SMALL_SEGMENT_THRESHOLD,
      metrics: definitions.map((definition) => ({ key: definition.metric_key,
        value: suppressed ? null : totals.get(definition.metric_key) ?? 0,
        definition: definitionByKey.get(definition.metric_key) ?? null })),
      series: suppressed ? [] : rows,
      mixedVersions: [...versions.entries()].filter(([, ids]) => ids.size > 1).map(([flowId, ids]) => ({ flowId, versions: [...ids] })),
      timezone: rows[0]?.timezone ?? null, updatedAt: rows.reduce<string | null>((latest, row) => !latest || row.rebuilt_at > latest ? row.rebuilt_at : latest, null),
      reconciliation,
    };
  }

  definitions() { return this.repository.metricDefinitions(); }
  usage(workspaceId: string, from: string, to: string) { return this.repository.usage(workspaceId, from, to); }
  alerts(workspaceId: string) { return this.repository.alerts(workspaceId); }

  refresh(input: Parameters<AnalyticsRepository["requestRefresh"]>[0]) {
    const days = (new Date(input.to).getTime() - new Date(input.from).getTime()) / 86_400_000;
    if (!Number.isFinite(days) || days < 0 || days > 366) throw new AppError("Período inválido", 400, "ANALYTICS_RANGE_INVALID");
    return this.repository.requestRefresh(input);
  }

  transitionAlert(input: Parameters<AnalyticsRepository["transitionAlert"]>[0]) { return this.repository.transitionAlert(input); }
}
