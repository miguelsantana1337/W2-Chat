import { useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Camera,
  Link2,
  MessageSquareText,
  PlugZap,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Unplug,
  X,
} from "lucide-react";
import { api } from "../api";
import { handleApiError } from "../App";
import type {
  AdminSettings,
  MetaAccountCandidate,
  MetaChannelConnection,
  SettingsPayload,
  WorkspaceRole,
} from "../types";
import { PageLoader } from "./ui";

interface Props {
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
  currentRole: WorkspaceRole;
}

type Tab = "meta" | "automation" | "messages";
type Draft = SettingsPayload;

const connectionLabels = {
  pending: "Finalizando conexão",
  active: "Instagram conectado",
  degraded: "Conectado com atenção",
  expired: "Reconexão necessária",
  revoked: "Acesso revogado",
  disconnected: "Instagram desconectado",
  error: "Falha na conexão",
} as const;

function toDraft(settings: AdminSettings): Draft {
  return {
    workspaceName: settings.workspaceName,
    publicBaseUrl: settings.publicBaseUrl,
    metaGraphBaseUrl: settings.metaGraphBaseUrl,
    metaApiVersion: settings.metaApiVersion,
    metaIgAccountId: settings.metaIgAccountId,
    giveawayKeyword: settings.giveawayKeyword,
    requiredInstagramProfiles: settings.requiredInstagramProfiles,
    welcomeMessage: settings.welcomeMessage,
    askWhatsappMessage: settings.askWhatsappMessage,
    askCityMessage: settings.askCityMessage,
    askNeighborhoodMessage: settings.askNeighborhoodMessage,
    askGiftRecipientMessage: settings.askGiftRecipientMessage,
    finalInstructions: settings.finalInstructions,
    proofReminderMessage: settings.proofReminderMessage,
    proofReceivedMessage: settings.proofReceivedMessage,
    alreadyReceivedMessage: settings.alreadyReceivedMessage,
  };
}

export function SettingsPage({ notify, onUnauthorized, currentRole }: Props) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [channel, setChannel] = useState<MetaChannelConnection | null>(null);
  const [tab, setTab] = useState<Tab>("meta");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [checking, setChecking] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [candidateSessionId, setCandidateSessionId] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<MetaAccountCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState("");
  const callbackHandled = useRef(false);
  const canManage = currentRole === "owner" || currentRole === "admin";

  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const oauthSessionId = query.get("meta_oauth");
    const oauthStatus = query.get("meta_status");

    Promise.all([api.settings(), api.metaConnection()])
      .then(async ([settings, connection]) => {
        setDraft(toDraft(settings));
        setChannel(connection);

        if (!callbackHandled.current && oauthSessionId && oauthStatus === "accounts_ready") {
          callbackHandled.current = true;
          setCandidateSessionId(oauthSessionId);
          const eligible = await api.metaOAuthCandidates(oauthSessionId);
          setCandidates(eligible);
          setSelectedCandidateId(eligible[0]?.id ?? "");
        } else if (!callbackHandled.current && oauthStatus) {
          callbackHandled.current = true;
          const messages: Record<string, string> = {
            cancelled: "A conexão com o Instagram foi cancelada.",
            failed: "A Meta não concluiu a autorização. Tente novamente.",
            no_eligible_accounts: "Nenhuma conta profissional elegível foi encontrada.",
            session_expired: "Sua sessão expirou durante a autorização. Entre novamente.",
          };
          notify(messages[oauthStatus] ?? "A autorização não pôde ser concluída.", "error");
        }

        if (oauthStatus || oauthSessionId) {
          window.history.replaceState(null, "", `${window.location.pathname}#settings`);
        }
      })
      .catch((error) => notify(handleApiError(error, onUnauthorized), "error"))
      .finally(() => setLoading(false));
  }, [notify, onUnauthorized]);

  if (loading || !draft || !channel) return <PageLoader />;

  function update<Key extends keyof Draft>(key: Key, value: Draft[Key]) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  async function save() {
    setSaving(true);
    try {
      const updated = await api.saveSettings(draft!);
      setDraft(toDraft(updated));
      notify("Configurações salvas e aplicadas ao fluxo.");
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setSaving(false);
    }
  }

  async function beginConnection() {
    setConnecting(true);
    try {
      const result = await api.startMetaOAuth();
      const destination = new URL(result.authorizationUrl);
      if (destination.protocol !== "https:" || destination.hostname !== "www.facebook.com") {
        throw new Error("Destino de autorização inválido.");
      }
      window.location.assign(destination.toString());
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
      setConnecting(false);
    }
  }

  async function connectSelectedAccount() {
    if (!candidateSessionId || !selectedCandidateId) return;
    setConnecting(true);
    try {
      const connection = await api.connectMetaAccount(candidateSessionId, selectedCandidateId);
      setChannel((current) => current ? { ...current, connection } : current);
      setCandidateSessionId(null);
      setCandidates([]);
      notify(
        connection.status === "active"
          ? "Instagram conectado e webhooks ativados."
          : "Instagram conectado. A assinatura dos eventos precisa de atenção.",
        connection.status === "active" ? "success" : "error",
      );
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setConnecting(false);
    }
  }

  async function checkHealth() {
    setChecking(true);
    try {
      const connection = await api.checkMetaHealth();
      setChannel((current) => current ? { ...current, connection } : current);
      notify(
        connection.status === "active"
          ? "Conexão com o Instagram verificada."
          : "A conexão precisa ser renovada.",
        connection.status === "active" ? "success" : "error",
      );
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setChecking(false);
    }
  }

  async function disconnect() {
    if (!window.confirm("Desconectar este Instagram e invalidar a credencial salva?")) return;
    setDisconnecting(true);
    try {
      await api.disconnectMeta();
      setChannel((current) => current ? {
        ...current,
        connection: current.connection
          ? { ...current.connection, status: "disconnected", tokenFingerprint: null }
          : null,
      } : current);
      notify("Instagram desconectado com segurança.");
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setDisconnecting(false);
    }
  }

  const account = channel.connection;
  const isHealthy = account?.status === "active";
  const needsReconnect = account && ["expired", "revoked", "disconnected", "error"].includes(account.status);
  const tabs = [
    { id: "meta" as const, label: "Integração Meta", icon: PlugZap },
    { id: "automation" as const, label: "Campanha", icon: Sparkles },
    { id: "messages" as const, label: "Mensagens", icon: MessageSquareText },
  ];

  return (
    <div className="page page--settings">
      <header className="page-header">
        <div>
          <span className="eyebrow">Central de controle</span>
          <h1>Configuração</h1>
          <p>Conecte o canal e personalize cada etapa da conversa.</p>
        </div>
        <div className={`connection-pill ${isHealthy ? "connection-pill--ready" : ""}`}>
          <span className="live-dot" />
          {account ? connectionLabels[account.status] : "Instagram não conectado"}
        </div>
      </header>

      <div className="settings-layout">
        <aside className="settings-tabs">
          {tabs.map((item, index) => {
            const Icon = item.icon;
            return (
              <button key={item.id} className={tab === item.id ? "settings-tab--active" : ""} onClick={() => setTab(item.id)}>
                <span className="settings-tab__number">0{index + 1}</span>
                <span className="settings-tab__icon"><Icon size={18} /></span>
                <span>{item.label}</span>
              </button>
            );
          })}
          <div className="settings-security"><ShieldCheck size={18} /><span><strong>Conexão protegida</strong>A W2 guarda a credencial criptografada e nunca a exibe no painel.</span></div>
        </aside>

        <div className="settings-content">
          {tab === "meta" && (
            <div className="settings-section">
              <div className="section-heading">
                <span className="section-heading__icon"><Camera size={20} /></span>
                <div><span className="eyebrow">Canal oficial</span><h2>Instagram profissional</h2><p>Autorize sua conta com o login da Meta. Nenhuma chave técnica é necessária.</p></div>
              </div>

              <label className="field field--wide settings-workspace-name">
                <span>Nome do painel</span>
                <input value={draft.workspaceName} onChange={(event) => update("workspaceName", event.target.value)} />
              </label>

              {!channel.configuration.ready ? (
                <div className="channel-notice channel-notice--warning" role="status">
                  <AlertTriangle size={20} />
                  <div><strong>Conexão em provisionamento</strong><span>A W2 ainda precisa ativar o aplicativo central da Meta neste ambiente.</span></div>
                </div>
              ) : account ? (
                <div className={`channel-card channel-card--${account.status}`}>
                  <div className="channel-card__identity">
                    <span className="channel-card__avatar"><Camera size={24} /></span>
                    <div>
                      <span className="eyebrow">Conta conectada</span>
                      <strong>{account.username ? `@${account.username}` : account.displayName ?? "Instagram profissional"}</strong>
                      <small>{connectionLabels[account.status]}</small>
                    </div>
                  </div>
                  <div className="channel-card__details">
                    <span><ShieldCheck size={15} /> Credencial protegida</span>
                    <span><CheckCircle2 size={15} /> Comentários e mensagens</span>
                    {account.lastHealthCheckAt ? <span>Última verificação: {new Date(account.lastHealthCheckAt).toLocaleString("pt-BR")}</span> : null}
                  </div>
                  {account.status === "degraded" ? (
                    <div className="channel-notice channel-notice--warning" role="status">
                      <AlertTriangle size={18} />
                      <span>A conta foi conectada, mas a inscrição de todos os eventos não foi confirmada.</span>
                    </div>
                  ) : null}
                  <div className="channel-card__actions">
                    {needsReconnect ? (
                      <button className="button button--primary" onClick={beginConnection} disabled={!canManage || connecting}>
                        {connecting ? <RefreshCw className="spin" size={17} /> : <Link2 size={17} />} Reconectar Instagram
                      </button>
                    ) : (
                      <button className="button button--secondary" onClick={checkHealth} disabled={!canManage || checking}>
                        <RefreshCw className={checking ? "spin" : ""} size={17} /> {checking ? "Verificando…" : "Verificar conexão"}
                      </button>
                    )}
                    <button className="text-button text-button--danger" onClick={disconnect} disabled={!canManage || disconnecting}>
                      <Unplug size={16} /> {disconnecting ? "Desconectando…" : "Desconectar"}
                    </button>
                  </div>
                </div>
              ) : (
                <div className="channel-empty">
                  <span className="channel-empty__icon"><Camera size={28} /></span>
                  <div><h3>Conecte sua conta profissional</h3><p>Você será levado à Meta para escolher a conta e aprovar comentários e mensagens.</p></div>
                  <button className="button button--primary" onClick={beginConnection} disabled={!canManage || connecting}>
                    {connecting ? <RefreshCw className="spin" size={17} /> : <Link2 size={17} />} {connecting ? "Abrindo Meta…" : "Conectar Instagram"}
                  </button>
                </div>
              )}

              <div className="channel-privacy">
                <ShieldCheck size={18} />
                <div><strong>Como protegemos a conexão</strong><p>O acesso é limitado ao workspace, a credencial é criptografada e pode ser revogada por você a qualquer momento.</p></div>
              </div>
            </div>
          )}

          {tab === "automation" && (
            <div className="settings-section">
              <div className="section-heading"><span className="section-heading__icon"><Sparkles size={20} /></span><div><span className="eyebrow">Gatilho</span><h2>Campanha do sorteio</h2><p>Defina quando a conversa começa e quais perfis precisam ser seguidos.</p></div></div>
              <div className="campaign-keyword">
                <div><span className="eyebrow">Palavra-chave</span><p>O comentário precisa conter esta palavra isolada.</p></div>
                <label><span>#</span><input value={draft.giveawayKeyword} onChange={(event) => update("giveawayKeyword", event.target.value.toUpperCase())} /></label>
              </div>
              <label className="field"><span>Perfis obrigatórios</span><textarea rows={3} value={draft.requiredInstagramProfiles.join(", ")} onChange={(event) => update("requiredInstagramProfiles", event.target.value.split(",").map((item) => item.trim()).filter(Boolean))} placeholder="@perfil1, @perfil2, @perfil3" /><small>Separe os perfis por vírgula. Eles serão incluídos na instrução final.</small></label>
              <div className="flow-preview">
                <div className="flow-preview__heading"><Send size={18} /><div><strong>Prévia do fluxo</strong><span>A experiência que o participante verá</span></div></div>
                <div className="flow-steps">
                  {["Comentário", "Nome", "WhatsApp", "Cidade", "Bairro", "Presenteado", "Print"].map((step, index) => <div key={step}><span>{index + 1}</span><strong>{step}</strong></div>)}
                </div>
              </div>
            </div>
          )}

          {tab === "messages" && (
            <div className="settings-section">
              <div className="section-heading"><span className="section-heading__icon"><MessageSquareText size={20} /></span><div><span className="eyebrow">Tom de voz</span><h2>Mensagens automáticas</h2><p>Personalize o que é enviado em cada etapa. Use <code>{"{{keyword}}"}</code> na abertura.</p></div></div>
              <div className="messages-list">
                {[
                  ["welcomeMessage", "01", "Abertura", "Enviada como resposta privada ao comentário."],
                  ["askWhatsappMessage", "02", "Pergunta: WhatsApp", "Enviada depois que a pessoa informa o nome."],
                  ["askCityMessage", "03", "Pergunta: cidade", "Enviada depois do WhatsApp."],
                  ["askNeighborhoodMessage", "04", "Pergunta: bairro", "Enviada depois da cidade."],
                  ["askGiftRecipientMessage", "05", "Pergunta: presenteado", "Última pergunta de cadastro."],
                  ["finalInstructions", "06", "Instrução para seguir e enviar print", "Os perfis obrigatórios são inseridos antes deste texto."],
                  ["proofReminderMessage", "07", "Lembrete do print", "Resposta quando chega texto em vez de imagem."],
                  ["proofReceivedMessage", "08", "Confirmação do print", "Enviada assim que uma imagem é detectada."],
                  ["alreadyReceivedMessage", "09", "Print já recebido", "Resposta para novas mensagens após o envio."],
                ].map(([key, number, title, description]) => (
                  <label className="message-field" key={key}>
                    <span className="message-field__number">{number}</span>
                    <span className="message-field__label"><strong>{title}</strong><small>{description}</small></span>
                    <textarea rows={3} value={draft[key as keyof Draft] as string} onChange={(event) => update(key as keyof Draft, event.target.value as never)} />
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="save-bar">
        <div><ShieldCheck size={17} /><span><strong>Alterações protegidas</strong><small>O novo fluxo passa a valer nos próximos eventos.</small></span></div>
        <button className="button button--primary" onClick={save} disabled={saving}>{saving ? <><RefreshCw className="spin" size={17} /> Salvando…</> : <><Save size={17} /> Salvar alterações</>}</button>
      </div>

      {candidateSessionId ? (
        <div className="dialog-backdrop" role="presentation">
          <section className="dialog-card meta-account-dialog" role="dialog" aria-modal="true" aria-labelledby="meta-account-title">
            <header>
              <div><span className="eyebrow">Autorização concluída</span><h2 id="meta-account-title">Escolha o Instagram</h2></div>
              <button className="icon-button" onClick={() => setCandidateSessionId(null)} disabled={connecting} aria-label="Fechar"><X size={18} /></button>
            </header>
            <p>Selecione a conta profissional que ficará vinculada somente a este workspace.</p>
            <fieldset className="meta-account-list">
              <legend>Contas elegíveis</legend>
              {candidates.map((candidate) => (
                <label key={candidate.id} className={selectedCandidateId === candidate.id ? "meta-account-option meta-account-option--selected" : "meta-account-option"}>
                  <input type="radio" name="meta-account" value={candidate.id} checked={selectedCandidateId === candidate.id} onChange={() => setSelectedCandidateId(candidate.id)} />
                  <span><Camera size={19} /></span>
                  <span><strong>{candidate.username ? `@${candidate.username}` : candidate.displayName}</strong><small>{candidate.displayName}</small></span>
                  {selectedCandidateId === candidate.id ? <CheckCircle2 size={19} /> : null}
                </label>
              ))}
            </fieldset>
            <div className="dialog-actions">
              <button className="button button--secondary" onClick={() => setCandidateSessionId(null)} disabled={connecting}>Cancelar</button>
              <button className="button button--primary" onClick={connectSelectedAccount} disabled={!selectedCandidateId || connecting}>
                {connecting ? <RefreshCw className="spin" size={17} /> : <Link2 size={17} />} {connecting ? "Conectando…" : "Conectar esta conta"}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  );
}
