import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";

export type OperationFailureKind = "webhook" | "outbox" | "media";

export interface OperationFailure {
  id: string;
  kind: OperationFailureKind;
  status: string;
  attempts: number;
  lastError: string | null;
  reference: string;
  createdAt: string;
  unknownDelivery: boolean;
}

export interface OperationQueueHealth {
  queued: number;
  deadLetters: number;
  unknownDelivery: number;
  oldestQueuedAt: string | null;
}

export interface OperationHealth {
  webhook: OperationQueueHealth;
  outbox: OperationQueueHealth;
  media: OperationQueueHealth;
}

export class OperationsRepository {
  constructor(private readonly db: SupabaseClient) {}

  async listFailures(workspaceId: string, kind: OperationFailureKind | "all", limit: number) {
    const requested = kind === "all"
      ? (["webhook", "outbox", "media"] as const)
      : ([kind] as const);
    const tasks = requested.map((item) => this.listKind(workspaceId, item, limit));
    const groups = await Promise.all(tasks);
    return groups
      .flat()
      .sort((left, right) => right.createdAt.localeCompare(left.createdAt))
      .slice(0, limit);
  }

  async health(workspaceId: string): Promise<OperationHealth> {
    const [webhook, outbox, media] = await Promise.all([
      this.queueHealth(workspaceId, "webhook_event_jobs", false),
      this.queueHealth(workspaceId, "outbound_commands", true),
      this.queueHealth(workspaceId, "media_capture_jobs", false),
    ]);
    return { webhook, outbox, media };
  }

  async replay(input: {
    workspaceId: string;
    kind: OperationFailureKind;
    id: string;
    reason: string;
    forceUnknownDelivery: boolean;
  }) {
    const { error } = await this.db.rpc("replay_operational_failure_scoped", {
      p_workspace_id: input.workspaceId,
      p_kind: input.kind,
      p_id: input.id,
      p_reason: input.reason,
      p_actor: "internal_admin",
      p_force_unknown_delivery: input.forceUnknownDelivery,
    });
    if (error) {
      const message = `${error.message} ${error.details ?? ""}`;
      if (message.includes("UNKNOWN_DELIVERY_REQUIRES_FORCE")) {
        throw new AppError(
          "Entrega desconhecida exige confirmação operacional reforçada.",
          409,
          "UNKNOWN_DELIVERY_REQUIRES_FORCE",
        );
      }
      if (message.includes("FAILURE_NOT_REPLAYABLE")) {
        throw new AppError("Item não está disponível para replay.", 409, "FAILURE_NOT_REPLAYABLE");
      }
      throw new AppError("Falha ao solicitar replay", 500, "OPERATION_REPLAY_ERROR", error);
    }
  }

  private async listKind(
    workspaceId: string,
    kind: OperationFailureKind,
    limit: number,
  ): Promise<OperationFailure[]> {
    if (kind === "webhook") {
      const { data, error } = await this.db
        .from("webhook_event_jobs")
        .select("id,event_id,status,attempts,last_error,created_at,webhook_events!inner(provider_event_id)")
        .eq("workspace_id", workspaceId)
        .eq("status", "dead_letter")
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new AppError("Falha ao listar dead letters", 500, "OPERATION_QUERY_ERROR", error);
      return (data ?? []).map((item) => ({
        id: item.id,
        kind,
        status: item.status,
        attempts: item.attempts,
        lastError: item.last_error,
        reference: this.relatedValue(item.webhook_events, "provider_event_id") ?? item.event_id,
        createdAt: item.created_at,
        unknownDelivery: false,
      }));
    }

    if (kind === "outbox") {
      const { data, error } = await this.db
        .from("outbound_commands")
        .select("id,logical_message_key,status,attempts,last_error,created_at")
        .eq("workspace_id", workspaceId)
        .in("status", ["dead_letter", "unknown_delivery"])
        .order("created_at", { ascending: false })
        .limit(limit);
      if (error) throw new AppError("Falha ao listar outbox", 500, "OPERATION_QUERY_ERROR", error);
      return (data ?? []).map((item) => ({
        id: item.id,
        kind,
        status: item.status,
        attempts: item.attempts,
        lastError: item.last_error,
        reference: item.logical_message_key,
        createdAt: item.created_at,
        unknownDelivery: item.status === "unknown_delivery",
      }));
    }

    const { data, error } = await this.db
      .from("media_capture_jobs")
      .select("id,lead_media_id,status,attempts,last_error,created_at")
      .eq("workspace_id", workspaceId)
      .eq("status", "dead_letter")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw new AppError("Falha ao listar mídia", 500, "OPERATION_QUERY_ERROR", error);
    return (data ?? []).map((item) => ({
      id: item.id,
      kind,
      status: item.status,
      attempts: item.attempts,
      lastError: item.last_error,
      reference: item.lead_media_id,
      createdAt: item.created_at,
      unknownDelivery: false,
    }));
  }

  private async queueHealth(workspaceId: string, table: string, includeUnknownDelivery: boolean) {
    const queuedStatuses = ["pending", "processing", "failed"];
    const [queued, deadLetters, unknownDelivery, oldestQueuedAt] = await Promise.all([
      this.countStatuses(workspaceId, table, queuedStatuses),
      this.countStatuses(workspaceId, table, ["dead_letter"]),
      includeUnknownDelivery
        ? this.countStatuses(workspaceId, table, ["unknown_delivery"])
        : Promise.resolve(0),
      this.oldestCreatedAt(workspaceId, table, queuedStatuses),
    ]);
    return { queued, deadLetters, unknownDelivery, oldestQueuedAt };
  }

  private async countStatuses(workspaceId: string, table: string, statuses: string[]) {
    const { count, error } = await this.db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", workspaceId)
      .in("status", statuses);
    if (error) {
      throw new AppError("Falha ao medir fila operacional", 500, "OPERATION_HEALTH_ERROR", error);
    }
    return count ?? 0;
  }

  private async oldestCreatedAt(workspaceId: string, table: string, statuses: string[]) {
    const { data, error } = await this.db
      .from(table)
      .select("created_at")
      .eq("workspace_id", workspaceId)
      .in("status", statuses)
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao medir idade da fila", 500, "OPERATION_HEALTH_ERROR", error);
    }
    return typeof data?.created_at === "string" ? data.created_at : null;
  }

  private relatedValue(value: unknown, key: string) {
    const related = Array.isArray(value) ? value[0] : value;
    if (!related || typeof related !== "object") return undefined;
    const candidate = (related as Record<string, unknown>)[key];
    return typeof candidate === "string" ? candidate : undefined;
  }
}
