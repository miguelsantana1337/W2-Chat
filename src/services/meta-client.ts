import { env } from "../config/env.js";
import { AppError } from "../lib/app-error.js";
import type { MetaSendResponse } from "../types/meta.js";
import type { MetaChannelService } from "./meta-channel.service.js";

interface ProviderErrorBody {
  error?: { code?: number; error_subcode?: number; type?: string };
}

export class MetaClient {
  constructor(private readonly channels: MetaChannelService) {}

  async sendPrivateReply(
    workspaceId: string,
    igAccountId: string,
    commentId: string,
    text: string,
  ) {
    return this.send(workspaceId, igAccountId, {
      recipient: { comment_id: commentId },
      message: { text },
    });
  }

  async sendText(
    workspaceId: string,
    igAccountId: string,
    recipientId: string,
    text: string,
  ) {
    return this.send(workspaceId, igAccountId, {
      recipient: { id: recipientId },
      message: { text },
    });
  }

  private async send(
    workspaceId: string,
    igAccountId: string,
    body: Record<string, unknown>,
  ) {
    const credential = await this.channels.credentialForSend(workspaceId, igAccountId);
    const messagesUrl = `https://graph.instagram.com/${env.META_API_VERSION}/${credential.externalAccountId}/messages`;
    let response: Response;
    try {
      response = await fetch(messagesUrl, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${credential.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
      });
    } catch (error) {
      throw new AppError("Meta API indisponível", 502, "META_NETWORK_ERROR", error);
    }

    const responseBody = (await response.json().catch(() => ({}))) as Record<string, unknown>
      & ProviderErrorBody;
    if (!response.ok) {
      throw new AppError(
        "Meta API rejeitou a mensagem",
        502,
        "META_API_ERROR",
        {
          status: response.status,
          providerCode: responseBody.error?.code,
          providerSubcode: responseBody.error?.error_subcode,
          providerType: responseBody.error?.type,
        },
      );
    }

    if (
      typeof responseBody.recipient_id !== "string" ||
      typeof responseBody.message_id !== "string"
    ) {
      throw new AppError("Resposta inesperada da Meta API", 502, "META_RESPONSE_ERROR");
    }

    return responseBody as unknown as MetaSendResponse;
  }

  async testConnection(workspaceId: string) {
    return this.channels.health(workspaceId);
  }
}
