import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, RefreshCw, RotateCcw, X } from "lucide-react";

import { api } from "../api";
import { handleApiError } from "../App";
import type { OperationFailure, OperationFailureKind, OperationHealth } from "../types";
import { EmptyState, PageLoader, formatDate } from "./ui";

interface Props {
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
}

const kindLabels: Record<OperationFailureKind, string> = {
  webhook: "Webhook",
  outbox: "Mensagem",
  media: "Mídia",
};

const emptyHealth: OperationHealth = {
  webhook: { queued: 0, deadLetters: 0, unknownDelivery: 0, oldestQueuedAt: null },
  outbox: { queued: 0, deadLetters: 0, unknownDelivery: 0, oldestQueuedAt: null },
  media: { queued: 0, deadLetters: 0, unknownDelivery: 0, oldestQueuedAt: null },
};

export function OperationsPage({ notify, onUnauthorized }: Props) {
  const [kind, setKind] = useState<OperationFailureKind | "all">("all");
  const [failures, setFailures] = useState<OperationFailure[]>([]);
  const [health, setHealth] = useState<OperationHealth>(emptyHealth);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<OperationFailure | null>(null);
  const [reason, setReason] = useState("");
  const [forceUnknownDelivery, setForceUnknownDelivery] = useState(false);
  const [replaying, setReplaying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [nextFailures, nextHealth] = await Promise.all([
        api.operationFailures(kind),
        api.operationHealth(),
      ]);
      setFailures(nextFailures);
      setHealth(nextHealth);
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setLoading(false);
    }
  }, [kind, notify, onUnauthorized]);

  useEffect(() => {
    void load();
  }, [load]);

  const closeReplay = useCallback(() => {
    setSelected(null);
    setReason("");
    setForceUnknownDelivery(false);
  }, []);

  useEffect(() => {
    if (!selected) return undefined;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") closeReplay();
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [closeReplay, selected]);

  async function submitReplay(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setReplaying(true);
    try {
      await api.replayOperation(selected, reason, forceUnknownDelivery);
      notify("Replay agendado e registrado na auditoria.");
      closeReplay();
      await load();
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setReplaying(false);
    }
  }

  return (
    <div className="page page--operations">
      <header className="page-header">
        <div>
          <span className="eyebrow">Confiabilidade</span>
          <h1>Operações</h1>
          <p>Diagnostique falhas esgotadas e solicite replay sem editar o banco.</p>
        </div>
        <button className="button button--secondary" onClick={() => void load()} disabled={loading}>
          <RefreshCw size={16} /> Atualizar
        </button>
      </header>

      <section className="operation-health-grid" aria-label="Saúde das filas">
        {(Object.keys(kindLabels) as OperationFailureKind[]).map((healthKind) => {
          const metric = health[healthKind];
          return (
            <article className="operation-health-card" key={healthKind}>
              <span>{kindLabels[healthKind]}</span>
              <strong>{metric.queued} na fila</strong>
              <small>
                {metric.deadLetters} dead letter
                {metric.unknownDelivery > 0 ? ` · ${metric.unknownDelivery} entrega(s) incerta(s)` : ""}
              </small>
              <small>
                {metric.oldestQueuedAt
                  ? `Mais antiga: ${formatDate(metric.oldestQueuedAt, true)}`
                  : "Sem espera acumulada"}
              </small>
            </article>
          );
        })}
      </section>

      <section className="operations-filter">
        <label className="field field--compact">
          <span>Tipo de falha</span>
          <select
            value={kind}
            onChange={(event) => setKind(event.target.value as OperationFailureKind | "all")}
          >
            <option value="all">Todos</option>
            <option value="webhook">Webhooks</option>
            <option value="outbox">Mensagens</option>
            <option value="media">Mídias</option>
          </select>
        </label>
      </section>

      <section className="panel operations-panel">
        {loading ? <PageLoader /> : failures.length === 0 ? (
          <EmptyState
            title="Nenhuma falha pendente"
            copy="Dead letters e entregas desconhecidas aparecerão aqui com contexto seguro."
          />
        ) : (
          <div className="operations-list">
            {failures.map((failure) => (
              <article className="operation-item" key={`${failure.kind}:${failure.id}`}>
                <div className="operation-item__icon"><AlertTriangle size={18} /></div>
                <div className="operation-item__main">
                  <span>{kindLabels[failure.kind]} · {failure.status}</span>
                  <strong>{failure.reference}</strong>
                  <small>
                    {failure.attempts} tentativa(s) · {formatDate(failure.createdAt, true)}
                  </small>
                  <p>{failure.lastError ?? "Falha sem detalhe adicional."}</p>
                </div>
                <button className="button button--secondary" onClick={() => setSelected(failure)}>
                  <RotateCcw size={15} /> Replay
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      {selected ? (
        <div className="drawer-layer drawer-layer--centered" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) closeReplay();
        }}>
          <form
            className="operation-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="operation-replay-title"
            onSubmit={submitReplay}
          >
            <header>
              <div>
                <span className="eyebrow">Replay auditado</span>
                <h2 id="operation-replay-title">{kindLabels[selected.kind]}</h2>
              </div>
              <button type="button" className="icon-button" onClick={closeReplay} aria-label="Fechar">
                <X size={18} />
              </button>
            </header>
            <p className="operation-dialog__reference">{selected.reference}</p>
            {selected.unknownDelivery ? (
              <div className="operation-warning" role="alert">
                <AlertTriangle size={18} />
                <span>
                  O provider pode já ter entregue esta mensagem. Reenviar pode duplicá-la; confirme somente após investigação.
                </span>
              </div>
            ) : null}
            <label className="field">
              <span>Motivo da recuperação</span>
              <textarea
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                minLength={10}
                maxLength={500}
                required
                autoFocus
              />
            </label>
            {selected.unknownDelivery ? (
              <label className="operation-force">
                <input
                  type="checkbox"
                  checked={forceUnknownDelivery}
                  onChange={(event) => setForceUnknownDelivery(event.target.checked)}
                  required
                />
                <span>Investiguei o provider e autorizo o risco de um novo envio.</span>
              </label>
            ) : null}
            <button className="button button--primary button--full" disabled={replaying}>
              {replaying ? "Agendando…" : "Confirmar replay"}
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
}
