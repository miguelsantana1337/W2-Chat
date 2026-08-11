import { useCallback, useEffect, useState } from "react";
import { Copy, RefreshCw, ShieldCheck, Trash2, UserPlus } from "lucide-react";

import { api } from "../api";
import { handleApiError } from "../App";
import type {
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
} from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";

interface Props {
  currentUserId: string;
  currentRole: WorkspaceRole;
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
}

const roleLabels: Record<WorkspaceRole, string> = {
  owner: "Owner",
  admin: "Admin",
  builder: "Builder",
  operator: "Operador",
  viewer: "Leitor",
};

const assignableRoles: Array<Exclude<WorkspaceRole, "owner">> = [
  "admin",
  "builder",
  "operator",
  "viewer",
];

export function MembersPage({ currentUserId, currentRole, notify, onUnauthorized }: Props) {
  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<WorkspaceRole, "owner">>("operator");
  const [inviteUrl, setInviteUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await api.members();
      setMembers(data.members);
      setInvitations(data.invitations);
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setLoading(false);
    }
  }, [notify, onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    setSubmitting(true);
    try {
      const result = await api.inviteMember(email, role);
      setInviteUrl(result.inviteUrl);
      setEmail("");
      notify("Convite criado. Compartilhe o link seguro uma única vez.");
      await load();
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setSubmitting(false);
    }
  }

  async function updateRole(userId: string, nextRole: WorkspaceRole) {
    try {
      await api.changeMemberRole(userId, nextRole);
      notify("Papel atualizado e auditado.");
      await load();
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    }
  }

  async function remove(userId: string) {
    if (!window.confirm("Remover o acesso deste membro ao workspace?")) return;
    try {
      await api.removeMember(userId);
      notify("Acesso removido.");
      await load();
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    }
  }

  async function copyInvite() {
    await navigator.clipboard.writeText(inviteUrl);
    notify("Link do convite copiado.");
  }

  return (
    <div className="page page--members">
      <header className="page-header">
        <div>
          <span className="eyebrow">Acesso e papéis</span>
          <h1>Equipe</h1>
          <p>Convide pessoas e conceda somente o acesso necessário.</p>
        </div>
        <button className="button button--secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={16} /> Atualizar
        </button>
      </header>

      <section className="panel member-invite-panel">
        <div className="panel__header">
          <div>
            <span className="eyebrow"><UserPlus size={13} /> Novo acesso</span>
            <h2>Convidar membro</h2>
          </div>
        </div>
        <form className="member-invite-form" onSubmit={invite}>
          <label className="field">
            <span>E-mail</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
            />
          </label>
          <label className="field">
            <span>Papel inicial</span>
            <select value={role} onChange={(event) => setRole(event.target.value as typeof role)}>
              {assignableRoles.map((item) => <option value={item} key={item}>{roleLabels[item]}</option>)}
            </select>
          </label>
          <button className="button button--primary" disabled={submitting}>
            {submitting ? "Criando…" : "Criar convite"}
          </button>
        </form>
        {inviteUrl ? (
          <div className="invite-link" role="status">
            <div>
              <strong>Link exibido somente nesta criação</strong>
              <span>{inviteUrl}</span>
            </div>
            <button type="button" className="button button--secondary" onClick={() => void copyInvite()}>
              <Copy size={15} /> Copiar
            </button>
          </div>
        ) : null}
      </section>

      <section className="panel members-panel">
        {loading ? <PageLoader /> : members.length === 0 ? (
          <EmptyState title="Nenhum membro" copy="O owner inicial aparecerá aqui." />
        ) : (
          <div className="members-list">
            {members.map((member) => {
              const isSelf = member.userId === currentUserId;
              const canChangeOwner = currentRole === "owner";
              return (
                <article className="member-item" key={member.userId}>
                  <div className="member-avatar"><ShieldCheck size={17} /></div>
                  <div className="member-item__identity">
                    <strong>{member.displayName ?? "Membro"}{isSelf ? " (você)" : ""}</strong>
                    <span>{member.userId}</span>
                    <small>Desde {formatDate(member.acceptedAt ?? member.createdAt, true)}</small>
                  </div>
                  <select
                    aria-label={`Papel de ${member.displayName ?? member.userId}`}
                    value={member.role}
                    disabled={member.role === "owner" && !canChangeOwner}
                    onChange={(event) => void updateRole(member.userId, event.target.value as WorkspaceRole)}
                  >
                    {canChangeOwner ? <option value="owner">Owner</option> : null}
                    {assignableRoles.map((item) => <option value={item} key={item}>{roleLabels[item]}</option>)}
                  </select>
                  <button
                    type="button"
                    className="icon-button icon-button--danger"
                    aria-label={`Remover ${member.displayName ?? "membro"}`}
                    onClick={() => void remove(member.userId)}
                  >
                    <Trash2 size={16} />
                  </button>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {invitations.length > 0 ? (
        <section className="panel pending-invitations">
          <div className="panel__header"><h2>Convites</h2></div>
          {invitations.map((invitation) => (
            <div className="invitation-item" key={invitation.id}>
              <strong>{invitation.email}</strong>
              <span>{roleLabels[invitation.role]} · {invitation.status}</span>
              <small>Expira em {formatDate(invitation.expiresAt, true)}</small>
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}
