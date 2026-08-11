import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  CircleDashed,
  Clock3,
  Settings2,
  Trophy,
  UsersRound,
} from "lucide-react";
import { api } from "../api";
import { handleApiError } from "../App";
import type { AdminSettings, DashboardStats, Lead, MetaChannelConnection } from "../types";
import { EmptyState, PageLoader, SetupItem, StatusBadge, formatDate } from "./ui";

interface Props {
  navigate: (view: "overview" | "leads" | "settings") => void;
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
}

export function OverviewPage({ navigate, notify, onUnauthorized }: Props) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [channel, setChannel] = useState<MetaChannelConnection | null>(null);
  const [recent, setRecent] = useState<Lead[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([api.stats(), api.settings(), api.metaConnection(), api.leads({ limit: 5 })])
      .then(([statsData, settingsData, channelData, leadsData]) => {
        setStats(statsData);
        setSettings(settingsData);
        setChannel(channelData);
        setRecent(leadsData.data);
      })
      .catch((error) => notify(handleApiError(error, onUnauthorized), "error"))
      .finally(() => setLoading(false));
  }, [notify, onUnauthorized]);

  if (loading) return <PageLoader />;

  const metrics = [
    {
      label: "Participantes",
      value: stats?.total ?? 0,
      detail: "total captado",
      icon: UsersRound,
      tone: "ink",
    },
    {
      label: "Em conversa",
      value: (stats?.byStatus.collecting ?? 0) + (stats?.byStatus.awaiting_proof ?? 0),
      detail: "fluxos ativos",
      icon: CircleDashed,
      tone: "blue",
    },
    {
      label: "Para validar",
      value: stats?.byStatus.awaiting_validation ?? 0,
      detail: "prints na fila",
      icon: Clock3,
      tone: "amber",
    },
    {
      label: "Validados",
      value: stats?.byStatus.validated ?? 0,
      detail: "participações aprovadas",
      icon: Trophy,
      tone: "green",
    },
  ];

  const channelReady = channel?.connection?.status === "active";
  const campaignReady = Boolean(settings?.giveawayKeyword && settings.welcomeMessage);
  const setupCount = [channel?.configuration.ready, channelReady, campaignReady].filter(Boolean).length;

  return (
    <div className="page page--overview">
      <header className="page-header page-header--hero">
        <div>
          <span className="eyebrow">Hoje no W2 Flow</span>
          <h1>Sua campanha, em movimento.</h1>
          <p>Acompanhe a conversa do comentário até a validação final.</p>
        </div>
        <button className="button button--primary" onClick={() => navigate("leads")}>
          Ver todos os leads <ArrowUpRight size={17} />
        </button>
      </header>

      <section className="metrics-grid" aria-label="Indicadores da campanha">
        {metrics.map((metric) => {
          const Icon = metric.icon;
          return (
            <article className={`metric-card metric-card--${metric.tone}`} key={metric.label}>
              <span className="metric-card__icon"><Icon size={20} /></span>
              <div className="metric-card__value">{metric.value.toLocaleString("pt-BR")}</div>
              <strong>{metric.label}</strong>
              <span>{metric.detail}</span>
            </article>
          );
        })}
      </section>

      <section className="overview-grid">
        <article className="panel recent-panel">
          <div className="panel__header">
            <div>
              <span className="eyebrow">Atividade recente</span>
              <h2>Novos participantes</h2>
            </div>
            <button className="text-button" onClick={() => navigate("leads")}>Ver lista <ArrowUpRight size={15} /></button>
          </div>
          {recent.length === 0 ? (
            <EmptyState title="Nenhum lead por aqui ainda" copy="Quando alguém comentar a palavra-chave, o participante aparecerá aqui." />
          ) : (
            <div className="recent-list">
              {recent.map((lead) => (
                <button className="recent-lead" key={lead.id} onClick={() => navigate("leads")}>
                  <span className="avatar">{(lead.full_name ?? lead.instagram_users.username ?? "I").slice(0, 1).toUpperCase()}</span>
                  <span className="recent-lead__identity">
                    <strong>{lead.full_name ?? `@${lead.instagram_users.username ?? "instagram"}`}</strong>
                    <small>{lead.city ?? "Cidade não informada"} · {formatDate(lead.created_at, true)}</small>
                  </span>
                  <StatusBadge status={lead.status} />
                </button>
              ))}
            </div>
          )}
        </article>

        <aside className="panel setup-panel">
          <div className="setup-panel__top">
            <span className="setup-panel__icon"><Settings2 size={20} /></span>
            <div className="setup-panel__score">{setupCount}/3</div>
          </div>
          <span className="eyebrow">Preparação</span>
          <h2>{setupCount === 3 ? "Integração pronta" : "Finalize a configuração"}</h2>
          <p>{setupCount === 3 ? "Tudo certo para receber comentários e responder no Direct." : "Faltam poucos passos para colocar sua automação no ar."}</p>
          <div className="setup-list">
            <SetupItem done={Boolean(channel?.configuration.ready)}>Aplicativo W2 disponível</SetupItem>
            <SetupItem done={channelReady}>Instagram conectado</SetupItem>
            <SetupItem done={campaignReady}>Campanha configurada</SetupItem>
          </div>
          <button className="button button--secondary button--full" onClick={() => navigate("settings")}>
            {setupCount === 3 ? <><CheckCircle2 size={17} /> Revisar configuração</> : <>Continuar configuração <ArrowUpRight size={17} /></>}
          </button>
        </aside>
      </section>
    </div>
  );
}
