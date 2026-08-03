import { Check, Inbox } from "lucide-react";
import type { LeadStatus } from "../types";
import { STATUS_LABELS } from "../types";

export function StatusBadge({ status }: { status: LeadStatus }) {
  return <span className={`status-badge status-badge--${status}`}>{STATUS_LABELS[status]}</span>;
}

export function PageLoader() {
  return (
    <div className="page-loader" aria-label="Carregando">
      <span /><span /><span />
    </div>
  );
}

export function EmptyState({
  title,
  copy,
}: {
  title: string;
  copy: string;
}) {
  return (
    <div className="empty-state">
      <span className="empty-state__icon"><Inbox size={24} /></span>
      <strong>{title}</strong>
      <p>{copy}</p>
    </div>
  );
}

export function SetupItem({ done, children }: { done: boolean; children: React.ReactNode }) {
  return (
    <div className={`setup-item ${done ? "setup-item--done" : ""}`}>
      <span className="setup-item__check">{done ? <Check size={14} /> : null}</span>
      <span>{children}</span>
    </div>
  );
}

export function formatDate(value: string | null | undefined, includeTime = false) {
  if (!value) return "—";
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "short",
    ...(includeTime ? { hour: "2-digit", minute: "2-digit" } : {}),
  }).format(new Date(value));
}

