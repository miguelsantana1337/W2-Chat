import { useEffect, useState } from "react";
import {
  ArrowUpRight,
  CheckCircle2,
  CircleDashed,
  Clock3,
  Settings2,
  Trophy,
  UsersRound,
  Workflow,
  Database,
  Map,
  X,
} from "lucide-react";
import { api } from "../api";
import { handleApiError } from "../App";
import type {
  AdminSettings,
  DashboardStats,
  GenericDomainSummary,
  Lead,
  MetaChannelConnection,
  OnboardingState,
} from "../types";
import { EmptyState, PageLoader, SetupItem, StatusBadge, formatDate } from "./ui";

interface Props {
  navigate: (view: "overview" | "leads" | "settings" | "flows" | "automation") => void;
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
}

export function OverviewPage({ navigate, notify, onUnauthorized }: Props) {
  const [stats, setStats] = useState<DashboardStats | null>(null);
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [channel, setChannel] = useState<MetaChannelConnection | null>(null);
  const [domain, setDomain] = useState<GenericDomainSummary | null>(null);
  const [recent, setRecent] = useState<Lead[]>([]);
  const [onboarding, setOnboarding] = useState<OnboardingState | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.stats(),
      api.settings(),
      api.metaConnection(),
      api.domainSummary(),
      api.leads({ limit: 5 }),
      api.onboarding(),
    ])
      .then(([statsData, settingsData, channelData, domainData, leadsData, onboardingData]) => {
        setStats(statsData);
        setSettings(settingsData);
        setChannel(channelData);
        setDomain(domainData);
        setRecent(leadsData.data);
        setOnboarding(onboardingData);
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

      {onboarding && !onboarding.completed ? onboarding.dismissed ? (
        <button className="onboarding-reopen" onClick={async () => { await api.setOnboardingVisibility(false); setOnboarding({ ...onboarding, dismissed: false }); }}><Map size={14} />Reabrir onboarding guiado</button>
      ) : (
        <section className="onboarding-panel" aria-label="Onboarding guiado"><header><div><Map size={18} /><span><strong>Primeiro fluxo publicado</strong><small>{onboarding.steps.filter((step) => step.complete).length}/{onboarding.steps.length} etapas derivadas do estado real</small></span></div><button aria-label="Dispensar orientação" onClick={async () => { await api.setOnboardingVisibility(true); setOnboarding({ ...onboarding, dismissed: true }); }}><X size={15} /></button></header><div>{onboarding.steps.map((step) => <button key={step.key} className={step.complete ? "onboarding-step--done" : ""} onClick={() => { if (step.key === "connection") navigate("settings"); else if (["draft","controlled_test","publication"].includes(step.key)) navigate("flows"); else if (step.key === "activation") navigate("automation"); }}><span>{step.complete ? <CheckCircle2 size={14} /> : <CircleDashed size={14} />}</span><strong>{step.label}</strong></button>)}</div><p>Ajuda versionada: conexão → template/draft → teste controlado → publicação → ativação. O progresso não avança por clique vazio. <a href={onboarding.help.href} target="_blank" rel="noreferrer">Abrir guia v{onboarding.help.version}</a></p></section>
      ) : null}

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

      {domain?.legacyFlow ? (
        <section className="panel domain-readiness" aria-labelledby="domain-readiness-title">
          <div className="domain-readiness__heading">
            <span className="setup-panel__icon"><Workflow size={20} /></span>
            <div>
              <span className="eyebrow">Migração segura</span>
              <h2 id="domain-readiness-title">Domínio genérico em paralelo</h2>
              <p>O sorteio legado continua operando enquanto a nova representação é validada.</p>
            </div>
            <span className="connection-pill connection-pill--ready"><span className="live-dot" /> reconciliado</span>
          </div>
          <div className="domain-readiness__metrics">
            <span><strong>{domain.contacts}</strong> contatos</span>
            <span><strong>{domain.identities}</strong> identidades</span>
            <span><strong>{domain.migratedEnrollments}</strong> participações</span>
            <span><strong>v{domain.legacyFlow.publishedVersion?.versionNumber ?? "—"}</strong> versão imutável</span>
          </div>
          <div className="domain-readiness__detail">
            <Database size={17} />
            <span>
              <strong>{domain.legacyFlow.name}</strong>
              <small>
                Campanha: {domain.legacyCampaign?.status ?? "indisponível"} · hash {domain.legacyFlow.publishedVersion?.contentHash.slice(0, 10) ?? "—"}
              </small>
            </span>
          </div>
        </section>
      ) : null}
    </div>
  );
}
