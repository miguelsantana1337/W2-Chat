import { useEffect, useState } from "react";
import { Activity, Building2, LockKeyhole, LogOut, ShieldCheck } from "lucide-react";

import { api } from "../api";
import type {
  PlatformIdentity,
  PlatformWorkspace,
  WorkspaceDiagnostics,
  GaReadiness,
} from "../types";

interface Props {
  onLogout: () => void;
}

export function PlatformConsolePage({ onLogout }: Props) {
  const [identity, setIdentity] = useState<PlatformIdentity | null>(null);
  const [workspaces, setWorkspaces] = useState<PlatformWorkspace[]>([]);
  const [selected, setSelected] = useState<PlatformWorkspace | null>(null);
  const [reason, setReason] = useState("");
  const [diagnostics, setDiagnostics] = useState<WorkspaceDiagnostics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [gate, setGate] = useState<GaReadiness | null>(null);

  useEffect(() => {
    Promise.all([api.platformSession(), api.platformWorkspaces(), api.gaReadiness("platform-v1")])
      .then(([nextIdentity, nextWorkspaces, nextGate]) => {
        setIdentity(nextIdentity);
        setWorkspaces(nextWorkspaces);
        setGate(nextGate);
      })
      .catch((cause) => setError(cause instanceof Error ? cause.message : "Acesso W2 negado."))
      .finally(() => setLoading(false));
  }, []);

  async function openDiagnostics(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setLoading(true);
    setError("");
    try {
      const grant = await api.grantPlatformSupportAccess(selected.id, reason);
      setDiagnostics(await api.platformDiagnostics(selected.id, grant.id));
      setReason("");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Não foi possível abrir o diagnóstico.");
    } finally {
      setLoading(false);
    }
  }

  if (loading && !identity) {
    return <main className="platform-console platform-console--center"><span>Validando acesso W2…</span></main>;
  }

  if (!identity) {
    return (
      <main className="platform-console platform-console--center">
        <LockKeyhole size={32} />
        <h1>Console W2 restrito</h1>
        <p>{error || "Sua conta não possui autorização separada de plataforma."}</p>
        <a className="button button--secondary" href="/">Voltar ao workspace</a>
      </main>
    );
  }

  return (
    <main className="platform-console">
      <header className="platform-console__header">
        <div>
          <span className="eyebrow"><ShieldCheck size={14} /> Operação interna W2</span>
          <h1>Saúde dos workspaces</h1>
          <p>Visão agregada sem conteúdo de mensagens. Papel ativo: {identity.role}.</p>
        </div>
        <button className="button button--secondary" onClick={onLogout}><LogOut size={16} /> Sair</button>
      </header>

      {error ? <div className="form-error" role="alert">{error}</div> : null}

      {gate ? <section className={`panel platform-gate ${gate.ready ? "platform-gate--ready" : ""}`}><div><ShieldCheck size={20}/><span><strong>{gate.gate}: {gate.ready ? "pronto" : "bloqueado"}</strong><small>O código não substitui aprovações e exercícios externos.</small></span></div>{gate.ready ? <p>Todas as evidências obrigatórias estão válidas.</p> : <ul>{gate.blockers.slice(0,8).map((blocker,index)=><li key={`${blocker.code}-${blocker.reference??index}`}>{blocker.message}</li>)}</ul>}</section> : null}

      <section className="platform-workspace-grid" aria-label="Workspaces da plataforma">
        {workspaces.map((workspace) => (
          <article className="panel platform-workspace-card" key={workspace.id}>
            <div className="platform-workspace-card__title">
              <Building2 size={18} />
              <div><strong>{workspace.name}</strong><small>{workspace.slug} · {workspace.status}</small></div>
            </div>
            <dl>
              <div><dt>Membros</dt><dd>{workspace.health.members}</dd></div>
              <div><dt>Leads</dt><dd>{workspace.health.leads}</dd></div>
              <div><dt>Dead letters</dt><dd>{workspace.health.deadLetters}</dd></div>
              <div><dt>Conexões degradadas</dt><dd>{workspace.health.degradedConnections}</dd></div>
              <div><dt>Lag de fila</dt><dd>{workspace.health.lagSeconds}s</dd></div>
              <div><dt>Retries</dt><dd>{workspace.health.retries}</dd></div>
              <div><dt>Falhas de envio</dt><dd>{workspace.health.deliveryFailures}</dd></div>
              <div><dt>E-mail/bounce</dt><dd>{workspace.health.notificationFailures}</dd></div>
              <div><dt>Alertas abertos</dt><dd>{workspace.health.openAlerts}</dd></div>
              <div><dt>Uso (30 dias)</dt><dd>{workspace.health.meteredUnits}</dd></div>
              <div><dt>Custo estimado</dt><dd>{workspace.health.estimatedCostMicros > 0 ? (workspace.health.estimatedCostMicros / 1_000_000).toFixed(4) : "não calibrado"}</dd></div>
            </dl>
            {identity.role !== "viewer" ? (
              <button
                className="button button--secondary"
                onClick={() => { setSelected(workspace); setDiagnostics(null); setError(""); }}
              >
                <Activity size={16} /> Solicitar diagnóstico
              </button>
            ) : null}
          </article>
        ))}
      </section>

      {selected ? (
        <div className="dialog-backdrop" role="presentation">
          <section className="dialog-card" role="dialog" aria-modal="true" aria-labelledby="support-title">
            <h2 id="support-title">Acesso temporário — {selected.name}</h2>
            {!diagnostics ? (
              <form onSubmit={openDiagnostics}>
                <p>Informe o motivo operacional. A concessão expira em 60 minutos e fica auditada.</p>
                <label className="field">
                  <span>Motivo do suporte</span>
                  <textarea
                    value={reason}
                    onChange={(event) => setReason(event.target.value)}
                    minLength={10}
                    maxLength={500}
                    required
                    autoFocus
                  />
                </label>
                <div className="dialog-actions">
                  <button type="button" className="button button--secondary" onClick={() => setSelected(null)}>Cancelar</button>
                  <button className="button button--primary" disabled={loading}>Autorizar e abrir</button>
                </div>
              </form>
            ) : (
              <div>
                <p>Diagnóstico agregado autorizado até {new Date(diagnostics.grantExpiresAt).toLocaleString("pt-BR")}.</p>
                <dl className="platform-diagnostics">
                  <div><dt>Leads</dt><dd>{diagnostics.aggregate.leads}</dd></div>
                  <div><dt>Webhooks na fila</dt><dd>{diagnostics.aggregate.webhookQueued}</dd></div>
                  <div><dt>Saídas na fila</dt><dd>{diagnostics.aggregate.outboxQueued}</dd></div>
                  <div><dt>Mídias na fila</dt><dd>{diagnostics.aggregate.mediaQueued}</dd></div>
                </dl>
                <div className="dialog-actions">
                  <button className="button button--primary" onClick={() => setSelected(null)}>Concluir</button>
                </div>
              </div>
            )}
          </section>
        </div>
      ) : null}
    </main>
  );
}
