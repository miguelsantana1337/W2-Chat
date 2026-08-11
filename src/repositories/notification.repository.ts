import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import { decryptSecret, encryptSecret } from "../utils/encryption.js";

export class NotificationRepository {
  constructor(private readonly db: SupabaseClient) {}

  async enqueue(input: { workspaceId?: string; eventKey: string; recipient: string; templateKey: string; templateVersion?: number; variables: Record<string, string>; trustedActionOrigin?: string }) {
    const version = input.templateVersion ?? 1;
    const { data, error } = await this.db.from("transactional_notification_outbox").upsert({
      workspace_id: input.workspaceId ?? null, event_key: input.eventKey,
      recipient_hash: createHash("sha256").update(input.recipient.trim().toLowerCase()).digest("hex"),
      encrypted_recipient: encryptSecret(input.recipient.trim().toLowerCase()), template_key: input.templateKey,
      template_version: version, variables: input.variables, trusted_action_origin: input.trustedActionOrigin ?? null,
    }, { onConflict: "event_key,recipient_hash,template_key,template_version", ignoreDuplicates: true }).select("id,status").maybeSingle();
    if (error) throw new AppError("Falha ao enfileirar notificação", 500, "NOTIFICATION_ENQUEUE_ERROR", error);
    return data;
  }

  async ownerRecipient(workspaceId: string) {
    const member = await this.db.from("workspace_memberships").select("user_id").eq("workspace_id", workspaceId)
      .eq("role", "owner").eq("status", "active").order("created_at").limit(1).maybeSingle();
    if (member.error || !member.data) return null;
    const user = await this.db.auth.admin.getUserById(member.data.user_id);
    return user.data.user?.email ?? null;
  }

  async enqueueConnectionAlerts(publicBaseUrl: string) {
    const channels = await this.db.from("channel_accounts").select("id,workspace_id,display_name,username,updated_at")
      .in("connection_status", ["expired","revoked","error"]);
    if (channels.error) throw channels.error;
    let count = 0;
    for (const channel of channels.data ?? []) {
      const recipient = await this.ownerRecipient(channel.workspace_id); if (!recipient) continue;
      const item = await this.enqueue({ workspaceId: channel.workspace_id, eventKey: `connection:${channel.id}:${channel.updated_at}`,
        recipient, templateKey: "connection_expired", variables: { channel_name: channel.display_name ?? channel.username ?? "Instagram",
          action_url: `${publicBaseUrl}/#settings` }, trustedActionOrigin: new URL(publicBaseUrl).origin });
      if (item) count += 1;
    }
    return count;
  }

  async template(key: string, version: number) {
    const { data, error } = await this.db.from("transactional_notification_templates").select("*")
      .eq("template_key", key).eq("version", version).maybeSingle();
    if (error || !data) throw new AppError("Template de notificação não encontrado", 500, "NOTIFICATION_TEMPLATE_MISSING", error);
    return data;
  }

  async recordProviderStatus(providerMessageId: string, status: "bounced" | "accepted") {
    let query = this.db.from("transactional_notification_outbox").update({ status,
      ...(status === "accepted" ? { accepted_at: new Date().toISOString() } : {}), locked_at: null })
      .eq("provider_message_id", providerMessageId);
    if (status === "accepted") query = query.neq("status", "bounced");
    const { data, error } = await query.select("id").maybeSingle();
    if (error) throw new AppError("Falha ao registrar estado do e-mail", 500, "NOTIFICATION_STATUS_ERROR", error);
    return data;
  }

  decryptRecipient(value: string) { return decryptSecret(value); }
  database() { return this.db; }
}
