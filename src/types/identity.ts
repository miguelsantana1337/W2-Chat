export const WORKSPACE_ROLES = ["owner", "admin", "builder", "operator", "viewer"] as const;
export type WorkspaceRole = (typeof WORKSPACE_ROLES)[number];

export interface WorkspaceSummary {
  id: string;
  slug: string;
  name: string;
  status: "active" | "suspended" | "pending_deletion" | "deleted";
  timezone: string;
  locale: string;
}

export interface WorkspaceMembershipSummary {
  userId: string;
  role: WorkspaceRole;
  status: "invited" | "active" | "disabled";
  workspace: WorkspaceSummary;
}

export interface UserIdentity {
  userId: string;
  email: string | null;
  displayName: string | null;
}

export interface RequestAuthContext extends UserIdentity {
  membership: WorkspaceMembershipSummary;
}
