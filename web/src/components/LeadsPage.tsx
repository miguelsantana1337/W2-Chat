import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ExternalLink,
  Filter,
  Image as ImageIcon,
  MapPin,
  MessageCircle,
  Search,
  UserRound,
  X,
  XCircle,
} from "lucide-react";
import { api } from "../api";
import { handleApiError } from "../App";
import type { Lead, LeadStatus } from "../types";
import { STATUS_LABELS } from "../types";
import { EmptyState, PageLoader, StatusBadge, formatDate } from "./ui";

interface Props {
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
  canManage: boolean;
}

const statusOptions = Object.entries(STATUS_LABELS) as Array<[LeadStatus, string]>;

export function LeadsPage({ notify, onUnauthorized, canManage }: Props) {
  const [leads, setLeads] = useState<Lead[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState<LeadStatus | "">("");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<Lead | null>(null);
  const [updating, setUpdating] = useState(false);
  const limit = 20;

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearch(search.trim());
      setPage(1);
    }, 350);
    return () => window.clearTimeout(timeout);
  }, [search]);

  useEffect(() => {
    setLoading(true);
    api.leads({ status, search: debouncedSearch, page, limit })
      .then((response) => {
        setLeads(response.data);
        setTotal(response.total);
      })
      .catch((error) => notify(handleApiError(error, onUnauthorized), "error"))
      .finally(() => setLoading(false));
  }, [status, debouncedSearch, page, notify, onUnauthorized]);

  useEffect(() => {
    if (!selected) return;
    const onKey = (event: KeyboardEvent) => event.key === "Escape" && setSelected(null);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selected]);

  const totalPages = Math.max(1, Math.ceil(total / limit));
  const range = useMemo(() => {
    if (total === 0) return "0";
    return `${(page - 1) * limit + 1}–${Math.min(page * limit, total)}`;
  }, [page, total]);

  async function changeStatus(next: LeadStatus) {
    if (!selected) return;
    setUpdating(true);
    try {
      await api.changeStatus(selected.id, next);
      const updated = { ...selected, status: next };
      setSelected(updated);
      setLeads((current) => current.map((lead) => lead.id === selected.id ? updated : lead));
      notify(`Lead marcado como ${STATUS_LABELS[next].toLowerCase()}.`);
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setUpdating(false);
    }
  }

  async function openMedia(mediaId: string) {
    try {
      const access = await api.mediaAccess(mediaId);
      window.open(access.url, "_blank", "noopener,noreferrer");
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    }
  }

  return (
    <div className="page page--leads">
      <header className="page-header">
        <div>
          <span className="eyebrow">Participantes</span>
          <h1>Leads da campanha</h1>
          <p>Revise os dados, confira os prints e acompanhe cada etapa.</p>
        </div>
        <div className="header-counter"><strong>{total}</strong><span>leads no total</span></div>
      </header>

      <section className="leads-toolbar" aria-label="Filtros de leads">
        <label className="search-field">
          <Search size={18} />
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Buscar por nome, WhatsApp ou cidade"
            aria-label="Buscar leads"
          />
          {search && <button onClick={() => setSearch("")} aria-label="Limpar busca"><X size={16} /></button>}
        </label>
        <label className="filter-select">
          <Filter size={17} />
          <select value={status} onChange={(event) => { setStatus(event.target.value as LeadStatus | ""); setPage(1); }}>
            <option value="">Todos os status</option>
            {statusOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
        </label>
      </section>

      <section className="panel leads-panel">
        {loading ? <PageLoader /> : leads.length === 0 ? (
          <EmptyState title="Nenhum lead encontrado" copy="Tente remover os filtros ou aguarde a chegada de novos participantes." />
        ) : (
          <>
            <div className="leads-table-wrap">
              <table className="leads-table">
                <thead>
                  <tr>
                    <th>Participante</th>
                    <th>Contato</th>
                    <th>Localização</th>
                    <th>Entrada</th>
                    <th>Status</th>
                    <th><span className="sr-only">Abrir</span></th>
                  </tr>
                </thead>
                <tbody>
                  {leads.map((lead) => (
                    <tr key={lead.id} onClick={() => setSelected(lead)}>
                      <td>
                        <div className="person-cell">
                          <span className="avatar">{(lead.full_name ?? lead.instagram_users.username ?? "I")[0]?.toUpperCase()}</span>
                          <span><strong>{lead.full_name ?? "Nome pendente"}</strong><small>@{lead.instagram_users.username ?? "instagram"}</small></span>
                        </div>
                      </td>
                      <td>{lead.whatsapp ?? <span className="muted">Ainda não informado</span>}</td>
                      <td>{lead.city ? `${lead.city}${lead.neighborhood ? ` · ${lead.neighborhood}` : ""}` : <span className="muted">Pendente</span>}</td>
                      <td>{formatDate(lead.created_at, true)}</td>
                      <td><StatusBadge status={lead.status} /></td>
                      <td><button className="row-action" aria-label={`Abrir ${lead.full_name ?? "lead"}`}><ArrowRight size={17} /></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="lead-cards">
              {leads.map((lead) => (
                <button className="lead-card" key={lead.id} onClick={() => setSelected(lead)}>
                  <span className="avatar">{(lead.full_name ?? lead.instagram_users.username ?? "I")[0]?.toUpperCase()}</span>
                  <span className="lead-card__main">
                    <strong>{lead.full_name ?? "Nome pendente"}</strong>
                    <small>@{lead.instagram_users.username ?? "instagram"}</small>
                    <StatusBadge status={lead.status} />
                  </span>
                  <ArrowRight size={18} />
                </button>
              ))}
            </div>
          </>
        )}
        <footer className="pagination">
          <span>Mostrando {range} de {total}</span>
          <div>
            <button disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} aria-label="Página anterior"><ArrowLeft size={17} /></button>
            <span>{page} / {totalPages}</span>
            <button disabled={page >= totalPages || loading} onClick={() => setPage((value) => value + 1)} aria-label="Próxima página"><ArrowRight size={17} /></button>
          </div>
        </footer>
      </section>

      {selected && (
        <div className="drawer-layer" role="presentation" onMouseDown={(event) => event.target === event.currentTarget && setSelected(null)}>
          <aside className="lead-drawer" role="dialog" aria-modal="true" aria-label="Detalhes do lead">
            <header className="lead-drawer__header">
              <div>
                <span className="eyebrow">Ficha do participante</span>
                <h2>{selected.full_name ?? "Lead em andamento"}</h2>
              </div>
              <button className="icon-button" onClick={() => setSelected(null)} aria-label="Fechar"><X size={19} /></button>
            </header>

            <div className="lead-drawer__body">
              <div className="lead-identity">
                <span className="avatar avatar--large">{(selected.full_name ?? selected.instagram_users.username ?? "I")[0]?.toUpperCase()}</span>
                <div><strong>@{selected.instagram_users.username ?? "instagram"}</strong><StatusBadge status={selected.status} /></div>
              </div>

              <section className="detail-section">
                <h3>Dados coletados</h3>
                <div className="detail-grid">
                  <div><span><UserRound size={15} /> Nome</span><strong>{selected.full_name ?? "Pendente"}</strong></div>
                  <div><span><MessageCircle size={15} /> WhatsApp</span><strong>{selected.whatsapp ?? "Pendente"}</strong></div>
                  <div><span><MapPin size={15} /> Cidade</span><strong>{selected.city ?? "Pendente"}</strong></div>
                  <div><span><MapPin size={15} /> Bairro</span><strong>{selected.neighborhood ?? "Pendente"}</strong></div>
                </div>
                <div className="gift-answer"><span>Quem quer presentear</span><strong>{selected.gift_recipient ?? "Pendente"}</strong></div>
              </section>

              <section className="detail-section">
                <h3>Comprovante</h3>
                {selected.lead_media.length === 0 ? (
                  <div className="proof-empty"><ImageIcon size={20} /><span>Nenhuma imagem recebida ainda.</span></div>
                ) : (
                  <div className="proof-grid">
                    {selected.lead_media.map((media, index) => media.capture_status === "captured" ? (
                      <button
                        type="button"
                        className="proof-image proof-image--access"
                        key={media.id}
                        onClick={() => openMedia(media.id)}
                      >
                        <ImageIcon size={28} />
                        <span><ExternalLink size={14} /> Abrir comprovante {index + 1}</span>
                      </button>
                    ) : (
                      <div className="proof-empty" key={media.id}>
                        <ImageIcon size={20} />
                        <span>
                          {media.capture_status === "dead_letter"
                            ? "Falha ao capturar a imagem. Consulte Operações."
                            : "Imagem em processamento seguro."}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              {canManage ? (
                <section className="detail-section">
                  <h3>Atualizar status</h3>
                  <div className="status-actions">
                    <button disabled={updating} className="status-action status-action--approve" onClick={() => changeStatus("validated")}><CheckCircle2 size={18} /> Validar participação</button>
                    <button disabled={updating} className="status-action status-action--reject" onClick={() => changeStatus("rejected")}><XCircle size={18} /> Rejeitar</button>
                  </div>
                  <label className="field field--compact">
                    <span>Outro status</span>
                    <select disabled={updating} value={selected.status} onChange={(event) => changeStatus(event.target.value as LeadStatus)}>
                      {statusOptions.map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                    </select>
                  </label>
                </section>
              ) : null}
            </div>
            <footer className="lead-drawer__footer"><Check size={15} /> Atualizações ficam registradas no histórico</footer>
          </aside>
        </div>
      )}
    </div>
  );
}
