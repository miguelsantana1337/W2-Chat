import type { WorkspaceRole } from "../types/identity.js";

export const PERMISSION_MATRIX = {
  "workspace.read": ["owner", "admin", "builder", "operator", "viewer"],
  "workspace.manage": ["owner", "admin"],
  "members.read": ["owner", "admin", "builder", "operator", "viewer"],
  "members.manage": ["owner", "admin"],
  "leads.read": ["owner", "admin", "builder", "operator", "viewer"],
  "leads.manage": ["owner", "admin", "operator"],
  "settings.read": ["owner", "admin", "builder", "operator", "viewer"],
  "settings.manage": ["owner", "admin"],
  "operations.read": ["owner", "admin", "operator"],
  "operations.replay": ["owner", "admin", "operator"],
  "domain.define": ["owner", "admin", "builder"],
  "contacts.manage": ["owner", "admin", "builder", "operator"],
  "campaigns.manage": ["owner", "admin"],
  "governance.read": ["owner", "admin", "operator"],
  "governance.manage": ["owner", "admin"],
} as const satisfies Record<string, readonly WorkspaceRole[]>;

export type WorkspacePermission = keyof typeof PERMISSION_MATRIX;

export function roleCan(role: WorkspaceRole, permission: WorkspacePermission) {
  return (PERMISSION_MATRIX[permission] as readonly WorkspaceRole[]).includes(role);
}
