import { useEffect, useMemo, useState } from "react";
import {
  Check,
  CheckCircle2,
  Clipboard,
  Cloud,
  Eye,
  EyeOff,
  KeyRound,
  MessageSquareText,
  PlugZap,
  RefreshCw,
  Save,
  Send,
  ShieldCheck,
  Sparkles,
  Webhook,
} from "lucide-react";
import { api } from "../api";
import { handleApiError } from "../App";
import type { AdminSettings, SettingsPayload } from "../types";
import { PageLoader } from "./ui";

interface Props {
  notify: (message: string, tone?: "success" | "error") => void;
  onUnauthorized: () => void;
}

type Tab = "meta" | "automation" | "messages";
type Draft = SettingsPayload & {
  metaAccessToken: string;
  metaAppSecret: string;
  metaVerifyToken: string;
};

function toDraft(settings: AdminSettings): Draft {
  return {
    workspaceName: settings.workspaceName,
    publicBaseUrl: settings.publicBaseUrl ?? "",
    metaGraphBaseUrl: settings.metaGraphBaseUrl,
    metaApiVersion: settings.metaApiVersion,
    metaIgAccountId: settings.metaIgAccountId ?? "",
    metaAccessToken: "",
    metaAppSecret: "",
    metaVerifyToken: "",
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

export function SettingsPage({ notify, onUnauthorized }: Props) {
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [tab, setTab] = useState<Tab>("meta");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [showSecrets, setShowSecrets] = useState(false);

  useEffect(() => {
    api.settings()
      .then((data) => {
        setSettings(data);
        setDraft(toDraft(data));
      })
      .catch((error) => notify(handleApiError(error, onUnauthorized), "error"))
      .finally(() => setLoading(false));
  }, [notify, onUnauthorized]);

  const webhookUrl = useMemo(() => {
    if (!draft?.publicBaseUrl) return null;
    return `${draft.publicBaseUrl.replace(/\/$/, "")}/webhooks/meta`;
  }, [draft?.publicBaseUrl]);

  if (loading || !draft || !settings) return <PageLoader />;

  function update<Key extends keyof Draft>(key: Key, value: Draft[Key]) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  function payload() {
    return {
      ...draft!,
      metaAccessToken: draft!.metaAccessToken || undefined,
      metaAppSecret: draft!.metaAppSecret || undefined,
      metaVerifyToken: draft!.metaVerifyToken || undefined,
    };
  }

  async function save(showNotice = true) {
    setSaving(true);
    try {
      const updated = await api.saveSettings(payload());
      setSettings(updated);
      setDraft(toDraft(updated));
      if (showNotice) notify("Configurações salvas e aplicadas ao fluxo.");
      return true;
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function testConnection() {
    setTesting(true);
    const saved = await save(false);
    if (!saved) {
      setTesting(false);
      return;
    }
    try {
      const result = await api.testMeta();
      notify(`Conexão aprovada${result.username ? ` para @${result.username}` : ""}.`);
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    } finally {
      setTesting(false);
    }
  }

  function generateVerifyToken() {
    const bytes = crypto.getRandomValues(new Uint8Array(24));
    update("metaVerifyToken", Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join(""));
    notify("Novo token gerado. Salve antes de configurar na Meta.");
  }

  async function copyWebhook() {
    if (!webhookUrl) return;
    await navigator.clipboard.writeText(webhookUrl);
    notify("URL do webhook copiada.");
  }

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
          <p>Ajuste a conexão, a campanha e cada mensagem da conversa.</p>
        </div>
        <div className={`connection-pill ${settings.isMetaReady ? "connection-pill--ready" : ""}`}>
          <span className="live-dot" /> {settings.isMetaReady ? "Credenciais salvas" : "Configuração incompleta"}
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
          <div className="settings-security"><ShieldCheck size={18} /><span><strong>Segredos protegidos</strong>Tokens são criptografados antes de ir ao banco.</span></div>
        </aside>

        <div className="settings-content">
          {tab === "meta" && (
            <div className="settings-section">
              <div className="section-heading">
                <span className="section-heading__icon"><PlugZap size={20} /></span>
                <div><span className="eyebrow">Conexão</span><h2>Meta & Instagram</h2><p>Dados usados para receber comentários e enviar mensagens no Direct.</p></div>
              </div>

              <div className="form-grid">
                <label className="field field--wide"><span>Nome do painel</span><input value={draft.workspaceName} onChange={(event) => update("workspaceName", event.target.value)} /></label>
                <label className="field field--wide"><span>URL pública do servidor</span><input type="url" value={draft.publicBaseUrl} onChange={(event) => update("publicBaseUrl", event.target.value)} placeholder="https://automacao.seudominio.com" /><small>Precisa usar HTTPS e estar acessível pela Meta.</small></label>
                <label className="field"><span>Modo de login</span><select value={draft.metaGraphBaseUrl} onChange={(event) => update("metaGraphBaseUrl", event.target.value as Draft["metaGraphBaseUrl"])}><option value="https://graph.instagram.com">Instagram Login</option><option value="https://graph.facebook.com">Facebook Login</option></select></label>
                <label className="field"><span>Versão da API</span><input value={draft.metaApiVersion} onChange={(event) => update("metaApiVersion", event.target.value)} placeholder="v23.0" /></label>
                <label className="field field--wide"><span>ID da conta profissional do Instagram</span><input value={draft.metaIgAccountId} onChange={(event) => update("metaIgAccountId", event.target.value)} placeholder="17841400000000000" /></label>
              </div>

              <div className="secret-block">
                <div className="secret-block__header"><div><KeyRound size={18} /><span><strong>Credenciais sensíveis</strong><small>Deixe em branco para manter o valor já salvo.</small></span></div><button className="text-button" onClick={() => setShowSecrets((value) => !value)}>{showSecrets ? <EyeOff size={16} /> : <Eye size={16} />}{showSecrets ? "Ocultar" : "Mostrar"}</button></div>
                <div className="form-grid">
                  <label className="field field--wide"><span>Access token {settings.hasMetaAccessToken && <em><Check size={12} /> salvo</em>}</span><input type={showSecrets ? "text" : "password"} value={draft.metaAccessToken} onChange={(event) => update("metaAccessToken", event.target.value)} placeholder={settings.hasMetaAccessToken ? "•••••••••••••••• (manter atual)" : "Cole o access token"} autoComplete="off" /></label>
                  <label className="field"><span>App Secret {settings.hasMetaAppSecret && <em><Check size={12} /> salvo</em>}</span><input type={showSecrets ? "text" : "password"} value={draft.metaAppSecret} onChange={(event) => update("metaAppSecret", event.target.value)} placeholder={settings.hasMetaAppSecret ? "•••••••• (manter atual)" : "App Secret"} autoComplete="off" /></label>
                  <label className="field"><span>Verify Token {settings.hasMetaVerifyToken && <em><Check size={12} /> salvo</em>}</span><div className="input-action"><input type={showSecrets ? "text" : "password"} value={draft.metaVerifyToken} onChange={(event) => update("metaVerifyToken", event.target.value)} placeholder={settings.hasMetaVerifyToken ? "•••••••• (manter atual)" : "Token criado por você"} autoComplete="off" /><button type="button" onClick={generateVerifyToken} title="Gerar token"><RefreshCw size={16} /></button></div></label>
                </div>
              </div>

              <div className="webhook-card">
                <span className="webhook-card__icon"><Webhook size={21} /></span>
                <div><span>Callback URL</span><code>{webhookUrl ?? "Informe a URL pública acima"}</code><small>Assine os campos <strong>comments</strong> e <strong>messages</strong> no painel da Meta.</small></div>
                <button className="icon-button" onClick={copyWebhook} disabled={!webhookUrl} aria-label="Copiar URL"><Clipboard size={17} /></button>
              </div>

              <button className="button button--secondary" onClick={testConnection} disabled={testing || saving}>{testing ? <><RefreshCw className="spin" size={17} /> Testando…</> : <><Cloud size={17} /> Salvar e testar conexão</>}</button>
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
        <button className="button button--primary" onClick={() => save()} disabled={saving}>{saving ? <><RefreshCw className="spin" size={17} /> Salvando…</> : <><Save size={17} /> Salvar alterações</>}</button>
      </div>
    </div>
  );
}

