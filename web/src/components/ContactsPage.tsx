import { AlertTriangle, Download, FilterX, Loader2, Search, Tags, Upload, UserRound, UsersRound, X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

import { api } from "../api";
import type { ContactDetail, ContactListItem, ContactTimelineEvent, CrmJob, SavedSegment } from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";

interface Props { notify: (message: string, tone?: "success" | "error") => void; onUnauthorized: () => void; }

export function ContactsPage({ notify, onUnauthorized }: Props) {
  const [items, setItems] = useState<ContactListItem[]>([]);
  const [selected, setSelected] = useState<ContactDetail | null>(null);
  const [timeline, setTimeline] = useState<ContactTimelineEvent[]>([]);
  const [segments, setSegments] = useState<SavedSegment[]>([]);
  const [jobs, setJobs] = useState<CrmJob[]>([]);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [nextCursor, setNextCursor] = useState<{ at: string; id: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [importCsv, setImportCsv] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<{ summary: { total: number; valid: number; invalid: number }; headers: string[] } | null>(null);

  const filters = useCallback(() => ({ search: search || undefined, status: status || undefined,
    from: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
    to: to ? new Date(`${to}T23:59:59`).toISOString() : undefined }), [from, search, status, to]);

  const load = useCallback(async (append = false) => {
    setLoading(true);
    try {
      const cursor = append ? nextCursor : null;
      const [result, saved, exports] = await Promise.all([
        api.contacts({ ...filters(), cursorAt: cursor?.at, cursorId: cursor?.id }), api.segments(), api.exportJobs(),
      ]);
      setItems((current) => append ? [...current, ...result.items.filter((item) => !current.some((old) => old.id === item.id))] : result.items);
      setNextCursor(result.nextCursor); setSegments(saved); setJobs(exports);
    } catch (error) {
      if (error instanceof Error && "status" in error && error.status === 401) onUnauthorized();
      else notify(error instanceof Error ? error.message : "Falha ao carregar contatos.", "error");
    } finally { setLoading(false); }
  }, [filters, nextCursor, notify, onUnauthorized]);

  useEffect(() => { void load(); }, []); // filtros são aplicados explicitamente pelo operador

  async function openContact(contactId: string) {
    setBusy(true);
    try { const [detail, events] = await Promise.all([api.contact(contactId), api.contactTimeline(contactId)]); setSelected(detail); setTimeline(events.items); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao abrir contato.", "error"); }
    finally { setBusy(false); }
  }

  async function saveCurrentSegment() {
    const name = window.prompt("Nome do segmento salvo:");
    if (!name) return;
    setBusy(true);
    try { await api.createSegment(name, filters()); setSegments(await api.segments()); notify("Segmento salvo com contagem dinâmica.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao salvar segmento.", "error"); }
    finally { setBusy(false); }
  }

  async function selectCsv(file: File) {
    setBusy(true);
    try {
      const csv = await file.text();
      const headers = csv.replace(/^\uFEFF/, "").split(/\r?\n/, 1)[0]!.split(",").map((item) => item.replaceAll('"', "").trim());
      const mapping = Object.fromEntries(headers.map((header) => [header,
        /e-?mail/i.test(header) ? "email" : /telefone|phone|whats/i.test(header) ? "phone" : /nome|name/i.test(header) ? "display_name" : "ignore"]));
      const dedupeRule = Object.values(mapping).includes("email") ? "email" : "phone";
      const preview = await api.previewContactImport(csv, mapping, dedupeRule);
      setImportCsv(csv); setImportPreview({ summary: preview.summary, headers: preview.headers });
    } catch (error) { notify(error instanceof Error ? error.message : "CSV inválido.", "error"); }
    finally { setBusy(false); }
  }

  async function confirmImport() {
    if (!importCsv || !importPreview) return;
    const mapping = Object.fromEntries(importPreview.headers.map((header) => [header,
      /e-?mail/i.test(header) ? "email" : /telefone|phone|whats/i.test(header) ? "phone" : /nome|name/i.test(header) ? "display_name" : "ignore"]));
    const dedupeRule = Object.values(mapping).includes("email") ? "email" : "phone";
    setBusy(true);
    try { await api.confirmContactImport(importCsv, mapping, dedupeRule, crypto.randomUUID()); setImportCsv(null); setImportPreview(null); notify("Importação enfileirada; o relatório será atualizado em segundo plano.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao importar.", "error"); }
    finally { setBusy(false); }
  }

  async function requestExport() {
    setBusy(true);
    try { await api.requestContactExport(filters(), crypto.randomUUID()); setJobs(await api.exportJobs()); notify("Exportação privada enfileirada.", "success"); }
    catch (error) { notify(error instanceof Error ? error.message : "Falha ao exportar.", "error"); }
    finally { setBusy(false); }
  }

  function clearFilters() { setSearch(""); setStatus(""); setFrom(""); setTo(""); }

  if (loading && items.length === 0) return <PageLoader />;
  return <section className="page">
    <header className="page-header"><div><span className="eyebrow">CRM</span><h1>Contatos</h1><p>Dados, segmentação e histórico operacional em um único lugar.</p></div><div className="page-actions"><label className="button button--secondary"><Upload size={16} />Importar CSV<input type="file" accept=".csv,text/csv" hidden onChange={(event) => event.target.files?.[0] && void selectCsv(event.target.files[0])} /></label><button className="button button--secondary" disabled={busy} onClick={() => void requestExport()}><Download size={16} />Exportar</button></div></header>
    <div className="crm-toolbar"><label><Search size={16} /><input aria-label="Buscar contatos" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nome, identidade, telefone ou e-mail" /></label><select aria-label="Status do contato" value={status} onChange={(event) => setStatus(event.target.value)}><option value="">Todos os status</option><option value="active">Ativo</option><option value="opted_out">Opt-out</option><option value="blocked">Bloqueado</option><option value="anonymized">Anonimizado</option></select><input aria-label="Período inicial" type="date" value={from} onChange={(event) => setFrom(event.target.value)} /><input aria-label="Período final" type="date" value={to} onChange={(event) => setTo(event.target.value)} /><button className="button button--primary" onClick={() => void load()}><Search size={15} />Aplicar</button><button className="icon-button" aria-label="Limpar filtros" onClick={clearFilters}><FilterX size={17} /></button></div>
    <div className="segment-strip"><button onClick={() => void saveCurrentSegment()}><Tags size={15} />Salvar filtros</button>{segments.filter((segment) => !segment.archived_at).map((segment) => <button key={segment.id} className={segment.degraded ? "segment--degraded" : ""} onClick={() => { const expression = segment.expression as Record<string, string>; setSearch(expression.search ?? ""); setStatus(expression.status ?? ""); }}><strong>{segment.name}</strong><small>{segment.degraded ? "Degradado" : `${segment.count}${segment.countCapped ? "+" : ""} contatos`}</small>{segment.degraded ? <AlertTriangle size={13} /> : null}</button>)}</div>
    {importPreview ? <div className="import-preview" role="dialog" aria-label="Prévia da importação"><div><strong>Prévia segura do CSV</strong><p>{importPreview.summary.total} linhas · {importPreview.summary.valid} válidas · {importPreview.summary.invalid} inválidas</p></div><button className="button button--primary" disabled={busy || importPreview.summary.valid === 0} onClick={() => void confirmImport()}>Confirmar importação assíncrona</button><button className="icon-button" aria-label="Cancelar importação" onClick={() => { setImportCsv(null); setImportPreview(null); }}><X size={16} /></button></div> : null}
    {items.length === 0 ? <EmptyState title="Nenhum contato encontrado" copy="Limpe os filtros ou aguarde a primeira interação/importação." /> : <div className="contacts-list">{items.map((contact) => <button key={contact.id} onClick={() => void openContact(contact.id)}><span className="avatar"><UserRound size={18} /></span><span><strong>{contact.display_name || contact.identities[0]?.username || "Contato sem nome"}</strong><small>{contact.email_normalized || contact.phone_e164 || contact.identities[0]?.external_contact_id}</small></span><span className="contact-tags">{contact.tags.slice(0, 2).map((tag) => <em key={tag.id} style={{ borderColor: tag.color }}>{tag.name}</em>)}</span><span className={`flow-status flow-status--${contact.status}`}>{contact.status}</span><time>{formatDate(contact.last_seen_at, true)}</time></button>)}</div>}
    {nextCursor ? <button className="button button--secondary load-more" disabled={loading} onClick={() => void load(true)}>{loading ? <Loader2 className="spin" size={15} /> : <UsersRound size={15} />}Carregar mais</button> : null}
    {jobs.some((job) => job.status === "completed") ? <aside className="export-ready"><Download size={16} /><span><strong>Exportação pronta</strong><small>Link privado, reautorizado e temporário.</small></span><button className="button button--secondary" onClick={async () => { const job = jobs.find((item) => item.status === "completed"); if (job) window.location.assign((await api.contactExportDownload(job.id)).url); }}>Baixar</button></aside> : null}
    {selected ? <aside className="contact-drawer"><header><div><UserRound size={18} /><span><strong>{selected.display_name || "Contato"}</strong><small>{selected.status}</small></span></div><button className="icon-button" aria-label="Fechar ficha" onClick={() => setSelected(null)}><X size={18} /></button></header><div className="contact-drawer__body"><section><strong>Identidades</strong>{selected.identities.map((identity) => <p key={identity.id}>@{identity.username || identity.external_contact_id} · {identity.provider}</p>)}</section><section><strong>Campos</strong>{selected.fields.length === 0 ? <p>Nenhum campo preenchido.</p> : selected.fields.map((field) => <p key={field.custom_field_definitions.id}><b>{field.custom_field_definitions.label}</b>: {String(field.value)}</p>)}</section><section><strong>Tags e campanhas</strong><p>{selected.tags.map((item) => item.tags.name).join(", ") || "Sem tags"}</p><p>{selected.campaigns.map((item) => item.campaigns.name).join(", ") || "Sem campanhas"}</p></section><section className="contact-timeline"><strong>Timeline</strong>{timeline.length === 0 ? <p>Nenhum evento registrado.</p> : timeline.map((event) => <article key={event.id}><span /><div><strong>{event.event_type.replaceAll("_", " ")}</strong><small>{event.actor_type} · {formatDate(event.occurred_at, true)}</small><p>{JSON.stringify(event.summary)}</p></div></article>)}</section></div></aside> : null}
    {busy ? <div className="page-busy" aria-live="polite"><Loader2 className="spin" size={18} />Processando</div> : null}
  </section>;
}
