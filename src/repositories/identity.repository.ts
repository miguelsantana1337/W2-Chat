import type { SupabaseClient } from "@supabase/supabase-js";

import { AppError } from "../lib/app-error.js";
import type {
  WorkspaceMembershipSummary,
  WorkspaceRole,
  WorkspaceSummary,
} from "../types/identity.js";

interface WorkspaceRelation {
  id: string;
  slug: string;
  name: string;
  status: WorkspaceSummary["status"];
  timezone: string;
  locale: string;
}

function relation(value: unknown): WorkspaceRelation | null {
  const item = Array.isArray(value) ? value[0] : value;
  if (!item || typeof item !== "object") return null;
  return item as WorkspaceRelation;
}

export class IdentityRepository {
  constructor(private readonly db: SupabaseClient) {}

  async listMemberships(userId: string): Promise<WorkspaceMembershipSummary[]> {
    const { data, error } = await this.db
      .from("workspace_memberships")
      .select("user_id,role,status,workspaces!inner(id,slug,name,status,timezone,locale)")
      .eq("user_id", userId)
      .eq("status", "active")
      .neq("workspaces.status", "deleted")
      .order("created_at", { ascending: true });
    if (error) {
      throw new AppError("Falha ao listar workspaces", 500, "WORKSPACE_QUERY_ERROR", error);
    }
    return (data ?? []).flatMap((item) => {
      const workspace = relation(item.workspaces);
      if (!workspace) return [];
      return [{
        userId: item.user_id,
        role: item.role as WorkspaceRole,
        status: item.status as WorkspaceMembershipSummary["status"],
        workspace,
      }];
    });
  }

  async findMembership(userId: string, workspaceId: string) {
    const memberships = await this.listMemberships(userId);
    return memberships.find((item) => item.workspace.id === workspaceId) ?? null;
  }

  async getDisplayName(userId: string) {
    const { data, error } = await this.db
      .from("user_profiles")
      .select("display_name,status")
      .eq("id", userId)
      .maybeSingle();
    if (error) {
      throw new AppError("Falha ao carregar perfil", 500, "PROFILE_QUERY_ERROR", error);
    }
    if (data?.status === "disabled") {
      throw new AppError("Usuário desativado", 403, "USER_DISABLED");
    }
    return typeof data?.display_name === "string" ? data.display_name : null;
  }

  async createWorkspace(userId: string, name: string, slug: string): Promise<WorkspaceSummary> {
    const { data, error } = await this.db.rpc("create_workspace_with_owner", {
      p_user_id: userId,
      p_name: name,
      p_slug: slug,
    });
    if (error) {
      const details = `${error.message} ${error.details ?? ""}`;
      if (details.includes("WORKSPACE_SLUG_TAKEN")) {
        throw new AppError("Este endereço de workspace já está em uso.", 409, "WORKSPACE_SLUG_TAKEN");
      }
      if (details.includes("WORKSPACE_SLUG_INVALID") || details.includes("WORKSPACE_NAME_INVALID")) {
        throw new AppError("Nome ou endereço do workspace inválido.", 400, "WORKSPACE_INVALID");
      }
      throw new AppError("Falha ao criar workspace", 500, "WORKSPACE_CREATE_ERROR", error);
    }
    const workspace = Array.isArray(data) ? data[0] : data;
    if (!workspace) {
      throw new AppError("Workspace não retornado", 500, "WORKSPACE_CREATE_ERROR");
    }
    return workspace as WorkspaceSummary;
  }

  async recordAuthEvent(input: {
    userId?: string;
    eventType: string;
    outcome: "success" | "failure";
    requestId?: string;
    emailHash?: string;
    ipHash?: string;
    metadata?: Record<string, unknown>;
  }) {
    const { error } = await this.db.from("auth_audit_events").insert({
      user_id: input.userId ?? null,
      event_type: input.eventType,
      outcome: input.outcome,
      request_id: input.requestId ?? null,
      email_hash: input.emailHash ?? null,
      ip_hash: input.ipHash ?? null,
      metadata: input.metadata ?? {},
    });
    if (error) {
      throw new AppError("Falha ao auditar autenticação", 500, "AUTH_AUDIT_ERROR", error);
    }
  }

  async listMembers(workspaceId: string) {
    const { data, error } = await this.db
      .from("workspace_memberships")
      .select("user_id,role,status,accepted_at,created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: true });
    if (error) {
      throw new AppError("Falha ao listar membros", 500, "MEMBER_QUERY_ERROR", error);
    }
    const userIds = (data ?? []).map((item) => item.user_id);
    const { data: profiles, error: profileError } = userIds.length > 0
      ? await this.db.from("user_profiles").select("id,display_name").in("id", userIds)
      : { data: [], error: null };
    if (profileError) {
      throw new AppError("Falha ao carregar perfis", 500, "MEMBER_QUERY_ERROR", profileError);
    }
    const displayNames = new Map(
      (profiles ?? []).map((profile) => [profile.id, profile.display_name as string | null]),
    );
    return (data ?? []).map((item) => ({
        userId: item.user_id,
        displayName: displayNames.get(item.user_id) ?? null,
        role: item.role as WorkspaceRole,
        status: item.status as "invited" | "active" | "disabled",
        acceptedAt: item.accepted_at,
        createdAt: item.created_at,
      }));
  }

  async listInvitations(workspaceId: string) {
    const { data, error } = await this.db
      .from("workspace_invitations")
      .select("id,email_normalized,role,status,expires_at,created_at")
      .eq("workspace_id", workspaceId)
      .order("created_at", { ascending: false });
    if (error) {
      throw new AppError("Falha ao listar convites", 500, "INVITATION_QUERY_ERROR", error);
    }
    return (data ?? []).map((item) => ({
      id: item.id,
      email: item.email_normalized,
      role: item.role as WorkspaceRole,
      status: item.status as "pending" | "accepted" | "revoked" | "expired",
      expiresAt: item.expires_at,
      createdAt: item.created_at,
    }));
  }

  async createInvitation(input: {
    actorUserId: string;
    workspaceId: string;
    email: string;
    role: Exclude<WorkspaceRole, "owner">;
    tokenHash: string;
    expiresAt: string;
    requestId?: string;
  }) {
    const { data, error } = await this.db.rpc("create_workspace_invitation", {
      p_actor_user_id: input.actorUserId,
      p_workspace_id: input.workspaceId,
      p_email_normalized: input.email,
      p_role: input.role,
      p_token_hash: `\\x${input.tokenHash}`,
      p_expires_at: input.expiresAt,
      p_request_id: input.requestId ?? null,
    });
    if (error) {
      const details = `${error.message} ${error.details ?? ""}`;
      if (details.includes("MEMBERSHIP_FORBIDDEN")) {
        throw new AppError("Sem permissão para convidar.", 403, "FORBIDDEN");
      }
      throw new AppError("Falha ao criar convite", 500, "INVITATION_CREATE_ERROR", error);
    }
    const invitation = Array.isArray(data) ? data[0] : data;
    if (!invitation) throw new AppError("Convite não retornado", 500, "INVITATION_CREATE_ERROR");
    return invitation as { id: string };
  }

  async acceptInvitation(userId: string, tokenHash: string) {
    const { data, error } = await this.db.rpc("accept_workspace_invitation", {
      p_user_id: userId,
      p_token_hash: `\\x${tokenHash}`,
    });
    if (error) {
      const details = `${error.message} ${error.details ?? ""}`;
      const code = details.includes("INVITATION_EXPIRED")
        ? "INVITATION_EXPIRED"
        : details.includes("INVITATION_EMAIL_MISMATCH")
          ? "INVITATION_EMAIL_MISMATCH"
          : "INVITATION_INVALID";
      throw new AppError("Convite inválido, expirado ou já utilizado.", 409, code);
    }
    return data as string;
  }

  async changeMembership(input: {
    actorUserId: string;
    workspaceId: string;
    memberUserId: string;
    role: WorkspaceRole;
    remove: boolean;
    requestId?: string;
  }) {
    const { error } = await this.db.rpc("change_workspace_membership", {
      p_actor_user_id: input.actorUserId,
      p_workspace_id: input.workspaceId,
      p_member_user_id: input.memberUserId,
      p_next_role: input.role,
      p_remove: input.remove,
      p_request_id: input.requestId ?? null,
    });
    if (error) {
      const details = `${error.message} ${error.details ?? ""}`;
      if (details.includes("LAST_OWNER_REQUIRED")) {
        throw new AppError("Transfira a propriedade antes de remover o último owner.", 409, "LAST_OWNER_REQUIRED");
      }
      if (details.includes("OWNER_CHANGE_REQUIRES_OWNER")) {
        throw new AppError("Somente owner pode alterar outro owner.", 403, "OWNER_REQUIRED");
      }
      if (details.includes("MEMBERSHIP_FORBIDDEN")) {
        throw new AppError("Sem permissão para administrar membros.", 403, "FORBIDDEN");
      }
      throw new AppError("Falha ao alterar membro", 500, "MEMBERSHIP_CHANGE_ERROR", error);
    }
  }
}
