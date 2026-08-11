import { AppError } from "../lib/app-error.js";
import type { MetaSendResponse } from "../types/meta.js";
import { SettingsService } from "./settings.service.js";

export class MetaClient {
  constructor(private readonly settings: SettingsService) {}

  async sendPrivateReply(workspaceId: string, commentId: string, text: string) {
    return this.send(workspaceId, {
      recipient: { comment_id: commentId },
      message: { text },
    });
  }

  async sendText(workspaceId: string, recipientId: string, text: string) {
    return this.send(workspaceId, {
      recipient: { id: recipientId },
      message: { text },
    });
  }

  private async send(workspaceId: string, body: Record<string, unknown>) {
    const settings = await this.settings.getRuntimeSettings(workspaceId);
    if (!settings.metaAccessToken || !settings.metaIgAccountId) {
      throw new AppError(
        "Integração Meta ainda não configurada",
        503,
        "META_NOT_CONFIGURED",
      );
    }
    const messagesUrl = `${settings.metaGraphBaseUrl}/${settings.metaApiVersion}/${settings.metaIgAccountId}/messages`;
    let response: Response;
    try {
      response = await fetch(messagesUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${settings.metaAccessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new AppError("Meta API indisponível", 502, "META_NETWORK_ERROR", error);
    }

    const responseBody = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new AppError(
        "Meta API rejeitou a mensagem",
        502,
        "META_API_ERROR",
        { status: response.status, response: responseBody },
      );
    }

    if (
      typeof responseBody.recipient_id !== "string" ||
      typeof responseBody.message_id !== "string"
    ) {
      throw new AppError("Resposta inesperada da Meta API", 502, "META_RESPONSE_ERROR", responseBody);
    }

    return responseBody as unknown as MetaSendResponse;
  }

  async testConnection(workspaceId: string) {
    const settings = await this.settings.getRuntimeSettings(workspaceId);
    if (!settings.metaAccessToken || !settings.metaIgAccountId) {
      throw new AppError("Informe o ID da conta e o access token", 400, "META_NOT_CONFIGURED");
    }

    const url = new URL(
      `${settings.metaGraphBaseUrl}/${settings.metaApiVersion}/${settings.metaIgAccountId}`,
    );
    url.searchParams.set("fields", "id,username,name");

    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${settings.metaAccessToken}` },
      signal: AbortSignal.timeout(15_000),
    });
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    if (!response.ok) {
      throw new AppError("A Meta rejeitou as credenciais", 400, "META_CONNECTION_FAILED", body);
    }
    return body;
  }
}
