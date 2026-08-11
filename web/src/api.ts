import type {
  AdminSettings,
  DashboardStats,
  LeadsResponse,
  LeadStatus,
  SettingsPayload,
  OperationFailure,
  OperationFailureKind,
  OperationHealth,
} from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
  ) {
    super(message);
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    credentials: "include",
    ...init,
    headers: {
      ...(init?.body ? { "Content-Type": "application/json" } : {}),
      ...init?.headers,
    },
  });

  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => ({}))) as {
    message?: string;
    data?: T;
  };
  if (!response.ok) {
    throw new ApiError(body.message ?? "Não foi possível concluir a operação.", response.status);
  }
  return body as T;
}

export const api = {
  async session() {
    return request<{ authenticated: boolean }>("/admin/session");
  },
  async login(apiKey: string) {
    return request<{ authenticated: boolean }>("/admin/session", {
      method: "POST",
      body: JSON.stringify({ apiKey }),
    });
  },
  async logout() {
    return request<void>("/admin/session", { method: "DELETE" });
  },
  async stats() {
    const response = await request<{ data: DashboardStats }>("/internal/stats");
    return response.data;
  },
  async leads(params: { status?: LeadStatus | ""; search?: string; page?: number; limit?: number }) {
    const query = new URLSearchParams();
    if (params.status) query.set("status", params.status);
    if (params.search) query.set("search", params.search);
    query.set("page", String(params.page ?? 1));
    query.set("limit", String(params.limit ?? 25));
    return request<LeadsResponse>(`/internal/leads?${query}`);
  },
  async changeStatus(leadId: string, status: LeadStatus, note?: string) {
    return request<{ data: unknown }>(`/internal/leads/${leadId}/status`, {
      method: "PATCH",
      body: JSON.stringify({ status, note, changedBy: "painel" }),
    });
  },
  async mediaAccess(mediaId: string) {
    const response = await request<{ data: { url: string; expiresInSeconds: number } }>(
      `/internal/media/${mediaId}/access`,
    );
    return response.data;
  },
  async operationFailures(kind: OperationFailureKind | "all" = "all") {
    const response = await request<{ data: OperationFailure[] }>(
      `/internal/operations/dead-letters?kind=${encodeURIComponent(kind)}`,
    );
    return response.data;
  },
  async operationHealth() {
    const response = await request<{ data: OperationHealth }>("/internal/operations/health");
    return response.data;
  },
  async replayOperation(
    failure: Pick<OperationFailure, "id" | "kind">,
    reason: string,
    forceUnknownDelivery: boolean,
  ) {
    return request<{ replayScheduled: boolean }>(
      `/internal/operations/dead-letters/${failure.kind}/${failure.id}/replay`,
      {
        method: "POST",
        body: JSON.stringify({ reason, confirm: true, forceUnknownDelivery }),
      },
    );
  },
  async settings() {
    const response = await request<{ data: AdminSettings }>("/internal/settings");
    return response.data;
  },
  async saveSettings(payload: SettingsPayload) {
    const response = await request<{ data: AdminSettings }>("/internal/settings", {
      method: "PUT",
      body: JSON.stringify(payload),
    });
    return response.data;
  },
  async testMeta() {
    const response = await request<{ data: { id?: string; username?: string; name?: string } }>(
      "/internal/settings/test-meta",
      { method: "POST" },
    );
    return response.data;
  },
};
