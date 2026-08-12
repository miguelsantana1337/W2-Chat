import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Activity,
  BarChart3,
  Building2,
  ChevronRight,
  LogOut,
  MessageCircleMore,
  Settings2,
  Sparkles,
  Target,
  UsersRound,
  UserRoundCog,
  Workflow,
  CreditCard,
  ShieldCheck,
} from "lucide-react";
import { api, ApiError } from "./api";
import { ContactsPage } from "./components/ContactsPage";
import { OverviewPage } from "./components/OverviewPage";
import { SettingsPage } from "./components/SettingsPage";
import { OperationsPage } from "./components/OperationsPage";
import { MembersPage } from "./components/MembersPage";
import { PlatformConsolePage } from "./components/PlatformConsolePage";
import { FlowBuilderPage } from "./components/FlowBuilderPage";
import { InboxPage } from "./components/InboxPage";
import { AutomationPage } from "./components/AutomationPage";
import { AnalyticsPage } from "./components/AnalyticsPage";
import { BillingPage } from "./components/BillingPage";
import { GovernancePage } from "./components/GovernancePage";
import type { AuthSession, WorkspaceMembership, WorkspaceRole } from "./types";

type View = "overview" | "analytics" | "flows" | "automation" | "leads" | "inbox" | "operations" | "billing" | "governance" | "members" | "settings";
type Toast = { message: string; tone: "success" | "error" } | null;

const navItems = [
  { id: "overview" as const, label: "Visão geral", icon: BarChart3, roles: null },
  { id: "analytics" as const, label: "Analytics", icon: Activity, roles: null },
  { id: "flows" as const, label: "Fluxos", icon: Workflow, roles: ["owner", "admin", "builder"] as WorkspaceRole[] },
  { id: "automation" as const, label: "Campanhas", icon: Target, roles: ["owner", "admin"] as WorkspaceRole[] },
  { id: "leads" as const, label: "Contatos", icon: UsersRound, roles: null },
  { id: "inbox" as const, label: "Inbox", icon: MessageCircleMore, roles: ["owner", "admin", "operator"] as WorkspaceRole[] },
  { id: "operations" as const, label: "Operações", icon: Activity, roles: ["owner", "admin", "operator"] as WorkspaceRole[] },
  { id: "billing" as const, label: "Assinatura", icon: CreditCard, roles: ["owner", "admin"] as WorkspaceRole[] },
  { id: "governance" as const, label: "Governança", icon: ShieldCheck, roles: ["owner", "admin", "operator"] as WorkspaceRole[] },
  { id: "members" as const, label: "Equipe", icon: UserRoundCog, roles: ["owner", "admin"] as WorkspaceRole[] },
  { id: "settings" as const, label: "Configuração", icon: Settings2, roles: ["owner", "admin"] as WorkspaceRole[] },
];

function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className={`brand ${compact ? "brand--compact" : ""}`}>
      <span className="brand__mark">W2</span>
      {!compact && (
        <span className="brand__type">
          <strong>W2 Flow</strong>
          <small>Instagram automation</small>
        </span>
      )}
    </div>
  );
}

type LegalPageKind = "privacidade" | "termos" | "exclusao";

const legalPages: Record<LegalPageKind, { title: string; eyebrow: string; sections: Array<{ title: string; body: string[] }> }> = {
  privacidade: {
    title: "Política de Privacidade",
    eyebrow: "Privacidade e proteção de dados",
    sections: [
      { title: "1. Sobre esta política", body: ["Esta política descreve como o W2 Chat trata dados no protótipo de automação de conversas e captação de contatos pelo Instagram. Cada empresa que conecta uma conta do Instagram é responsável pela sua operação e pelo relacionamento com seus próprios contatos."] },
      { title: "2. Dados tratados", body: ["Podemos tratar dados da conta administrativa, do workspace, identificadores técnicos da integração com a Meta, comentários, mensagens, campos informados pelo contato, mídias enviadas, histórico das automações e registros técnicos de segurança e operação.", "Credenciais de integração são mantidas somente no servidor e protegidas por criptografia. O W2 Chat não usa o conteúdo das conversas para treinar modelos de inteligência artificial."] },
      { title: "3. Finalidades", body: ["Os dados são usados para autenticar usuários, conectar contas autorizadas do Instagram, executar fluxos configurados pelo operador, organizar contatos e conversas, enviar respostas solicitadas, diagnosticar falhas e preservar segurança, auditoria e continuidade operacional."] },
      { title: "4. Compartilhamento e infraestrutura", body: ["O funcionamento depende de serviços de infraestrutura e integração, incluindo Meta, Supabase e Vercel. O compartilhamento é limitado ao necessário para entregar, armazenar e proteger o serviço. Não vendemos dados pessoais."] },
      { title: "5. Retenção e segurança", body: ["O W2 Chat aplica isolamento por workspace, controle de acesso por função, registros de auditoria e rotinas de retenção e exclusão. Os prazos podem variar conforme a configuração e as obrigações aplicáveis à empresa que opera o workspace."] },
      { title: "6. Direitos do titular", body: ["Solicitações de acesso, correção, exportação, anonimização ou exclusão devem ser encaminhadas à empresa responsável pela conta do Instagram com a qual o titular interagiu. Operadores autorizados registram e acompanham essas solicitações na área Governança do W2 Chat."] },
    ],
  },
  termos: {
    title: "Termos de Uso",
    eyebrow: "Regras do protótipo W2 Chat",
    sections: [
      { title: "1. Escopo", body: ["O W2 Chat é um protótipo privado de automação personalizável para Instagram. Nesta fase, o acesso é destinado a testes técnicos, validação operacional e análise da Meta. Não há plano pago nem provider de cobrança ativo."] },
      { title: "2. Responsabilidade do operador", body: ["Quem administra um workspace deve conectar apenas contas que esteja autorizado a operar, obter as bases legais e consentimentos aplicáveis, fornecer informações verdadeiras e respeitar as políticas da Meta, a legislação e os direitos dos contatos."] },
      { title: "3. Uso aceitável", body: ["Não é permitido usar a ferramenta para fraude, assédio, coleta ilícita, spam, violação de direitos, tentativa de acesso indevido ou qualquer automação proibida pela Meta. O acesso pode ser suspenso para proteger usuários, dados ou infraestrutura."] },
      { title: "4. Disponibilidade do protótipo", body: ["Recursos podem ser ajustados durante os testes. Integrações dependem de plataformas externas e das permissões concedidas por elas. O operador deve revisar fluxos e mensagens antes de publicá-los e acompanhar a operação."] },
      { title: "5. Dados e encerramento", body: ["O operador pode desconectar o canal e solicitar a exclusão do workspace pelas funções de Governança. Pedidos de titulares seguem o processo descrito na Política de Privacidade e nas instruções de exclusão de dados."] },
    ],
  },
  exclusao: {
    title: "Exclusão de Dados",
    eyebrow: "Instruções para titulares e operadores",
    sections: [
      { title: "Se você conversou com uma empresa", body: ["Solicite acesso, correção ou exclusão diretamente à empresa responsável pela conta do Instagram com a qual você interagiu. Informe o perfil usado na conversa e os dados necessários para que ela confirme sua identidade sem pedir informações excessivas."] },
      { title: "Se você administra um workspace", body: ["Entre no W2 Chat, abra Governança, registre a solicitação do titular, gere a prévia, resolva eventuais retenções legais e conclua a aprovação exigida. O processo registra evidências e executa exportação, anonimização ou exclusão conforme o pedido aprovado."] },
      { title: "Para desconectar a Meta", body: ["Na área Configuração, desconecte o canal do Instagram para revogar a operação no W2 Chat. Você também pode remover o aplicativo pelas configurações de integrações comerciais da sua conta Meta. A desconexão impede novos eventos, mas não substitui um pedido de exclusão dos dados já armazenados."] },
      { title: "Para excluir todo o workspace", body: ["O proprietário pode iniciar a exclusão na área Governança. A ação exige reautenticação, confirmação explícita e período de segurança. Depois da aprovação, dados operacionais são excluídos ou anonimizados e objetos privados são removidos conforme as políticas vigentes."] },
    ],
  },
};

function LegalPage({ kind }: { kind: LegalPageKind }) {
  const page = legalPages[kind];
  return (
    <main className="legal-shell">
      <header className="legal-header">
        <a href="/" aria-label="Voltar ao W2 Chat"><Logo /></a>
        <nav aria-label="Documentos legais">
          <a href="/legal/privacidade">Privacidade</a>
          <a href="/legal/termos">Termos</a>
          <a href="/legal/exclusao">Exclusão de dados</a>
        </nav>
      </header>
      <article className="legal-document">
        <span className="eyebrow">{page.eyebrow}</span>
        <h1>{page.title}</h1>
        <p className="legal-updated">Versão do protótipo · atualizada em 12 de agosto de 2026</p>
        {page.sections.map((section) => (
          <section key={section.title}>
            <h2>{section.title}</h2>
            {section.body.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </section>
        ))}
      </article>
      <footer className="legal-footer">W2 Chat · automação configurável para Instagram</footer>
    </main>
  );
}

type AuthMode = "login" | "signup" | "recovery";
type RecoveryTokens = { accessToken: string; refreshToken: string };

function readRecoveryTokens(): RecoveryTokens | null {
  const params = new URLSearchParams(window.location.hash.replace(/^#/, ""));
  const accessToken = params.get("access_token");
  const refreshToken = params.get("refresh_token");
  if (params.get("type") !== "recovery" || !accessToken || !refreshToken) return null;
  window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  return { accessToken, refreshToken };
}

function Login({ onSuccess }: { onSuccess: (session: AuthSession) => void }) {
  const [mode, setMode] = useState<AuthMode>("login");
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setNotice("");
    try {
      if (mode === "recovery") {
        await api.requestRecovery(email);
        setNotice("Se a conta existir, você receberá as instruções de recuperação por e-mail.");
        return;
      }
      const session = mode === "signup"
        ? await api.signup(displayName, email, password)
        : await api.login(email, password);
      if (session.requiresEmailConfirmation) {
        setNotice("Conta criada. Confirme o e-mail para continuar.");
        setMode("login");
        return;
      }
      onSuccess(session);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível entrar.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login-shell">
      <section className="login-story">
        <Logo />
        <div className="login-story__copy">
          <span className="eyebrow eyebrow--light"><Sparkles size={14} /> Operação em um só lugar</span>
          <h1>Comentários viram conversas. Conversas viram oportunidades.</h1>
          <p>
            Configure a campanha, acompanhe cada participante e valide os prints sem sair do painel.
          </p>
        </div>
        <div className="login-story__signal">
          <span className="live-dot" /> Webhook preparado para receber eventos
        </div>
      </section>
      <section className="login-access">
        <form className="login-card" onSubmit={submit}>
          <div className="login-card__icon"><Building2 size={22} /></div>
          <span className="eyebrow">Acesso administrativo</span>
          <h2>{mode === "signup" ? "Crie sua conta." : mode === "recovery" ? "Recupere o acesso." : "Bom ter você de volta."}</h2>
          <p>
            {mode === "signup"
              ? "Você criará o primeiro workspace logo após entrar."
              : mode === "recovery"
                ? "Enviaremos um link seguro se o e-mail estiver cadastrado."
                : "Entre com sua identidade; nenhuma chave técnica é aceita aqui."}
          </p>
          {mode === "signup" ? (
            <label className="field">
              <span>Seu nome</span>
              <input
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
                autoComplete="name"
                minLength={2}
                required
                autoFocus
              />
            </label>
          ) : null}
          <label className="field">
            <span>E-mail</span>
            <input
              type="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              autoComplete="email"
              required
              autoFocus={mode !== "signup"}
            />
          </label>
          {mode !== "recovery" ? (
            <label className="field">
              <span>Senha</span>
              <input
                type="password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                autoComplete={mode === "signup" ? "new-password" : "current-password"}
                minLength={8}
                required
              />
            </label>
          ) : null}
          {error && <div className="form-error" role="alert">{error}</div>}
          {notice && <div className="form-notice" role="status">{notice}</div>}
          <button className="button button--primary button--full" disabled={loading}>
            {loading
              ? "Processando…"
              : mode === "signup"
                ? "Criar conta"
                : mode === "recovery"
                  ? "Enviar recuperação"
                  : "Entrar no painel"}
            {!loading && <ArrowRight size={17} />}
          </button>
          <div className="auth-mode-actions">
            {mode !== "login" ? <button type="button" onClick={() => setMode("login")}>Já tenho conta</button> : null}
            {mode !== "signup" ? <button type="button" onClick={() => setMode("signup")}>Criar conta</button> : null}
            {mode !== "recovery" ? <button type="button" onClick={() => setMode("recovery")}>Esqueci a senha</button> : null}
          </div>
          <small className="login-card__help">A sessão é protegida em cookie seguro e expira automaticamente.</small>
          <nav className="login-legal-links" aria-label="Documentos legais">
            <a href="/legal/privacidade">Privacidade</a>
            <a href="/legal/termos">Termos</a>
            <a href="/legal/exclusao">Exclusão de dados</a>
          </nav>
        </form>
      </section>
    </main>
  );
}

function WorkspaceGate({
  session,
  onReady,
}: {
  session: AuthSession;
  onReady: (membership: WorkspaceMembership) => void;
}) {
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  function updateName(value: string) {
    setName(value);
    setSlug(value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 50));
  }

  async function create(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      onReady(await api.createWorkspace(name, slug));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível criar o workspace.");
    } finally {
      setLoading(false);
    }
  }

  async function select(workspaceId: string) {
    setLoading(true);
    setError("");
    try {
      onReady(await api.selectWorkspace(workspaceId));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Acesso ao workspace negado.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="workspace-gate">
      <Logo />
      <section className="workspace-gate__card">
        <div className="login-card__icon"><Building2 size={23} /></div>
        <span className="eyebrow">Contexto de trabalho</span>
        <h1>{session.workspaces.length > 0 ? "Escolha um workspace" : "Crie seu workspace"}</h1>
        <p>Todo contato, fluxo e integração pertence a um workspace isolado.</p>
        {session.workspaces.length > 0 ? (
          <div className="workspace-choice-list">
            {session.workspaces.map((membership) => (
              <button
                type="button"
                key={membership.workspace.id}
                onClick={() => void select(membership.workspace.id)}
                disabled={loading}
              >
                <span><Building2 size={18} /></span>
                <strong>{membership.workspace.name}</strong>
                <small>{membership.role}</small>
                <ArrowRight size={16} />
              </button>
            ))}
          </div>
        ) : (
          <form onSubmit={create}>
            <label className="field">
              <span>Nome da empresa</span>
              <input value={name} onChange={(event) => updateName(event.target.value)} minLength={2} required autoFocus />
            </label>
            <label className="field">
              <span>Endereço do workspace</span>
              <input value={slug} onChange={(event) => setSlug(event.target.value)} pattern="[a-z0-9]+(?:-[a-z0-9]+)*" minLength={3} required />
            </label>
            <button className="button button--primary button--full" disabled={loading || slug.length < 3}>
              {loading ? "Criando…" : "Criar workspace"}
            </button>
          </form>
        )}
        {error ? <div className="form-error" role="alert">{error}</div> : null}
      </section>
    </main>
  );
}

function ResetPassword({
  tokens,
  onSuccess,
  onCancel,
}: {
  tokens: RecoveryTokens;
  onSuccess: (session: AuthSession) => void;
  onCancel: () => void;
}) {
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirmation) {
      setError("As senhas não coincidem.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      onSuccess(await api.confirmRecovery(tokens.accessToken, tokens.refreshToken, password));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Não foi possível atualizar a senha.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="workspace-gate">
      <Logo />
      <form className="workspace-gate__card login-card" onSubmit={submit}>
        <div className="login-card__icon"><Building2 size={23} /></div>
        <span className="eyebrow">Recuperação segura</span>
        <h2>Defina uma nova senha.</h2>
        <p>O link será invalidado pelo provedor após a troca.</p>
        <label className="field">
          <span>Nova senha</span>
          <input type="password" minLength={8} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" required autoFocus />
        </label>
        <label className="field">
          <span>Confirmar senha</span>
          <input type="password" minLength={8} value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="new-password" required />
        </label>
        {error ? <div className="form-error" role="alert">{error}</div> : null}
        <button className="button button--primary button--full" disabled={loading}>
          {loading ? "Atualizando…" : "Atualizar senha"}
        </button>
        <button type="button" className="text-button" onClick={onCancel}>Voltar para o login</button>
      </form>
    </main>
  );
}

function ProductApp() {
  const [session, setSession] = useState<AuthSession | null>(null);
  const [recoveryTokens, setRecoveryTokens] = useState<RecoveryTokens | null>(readRecoveryTokens);
  const [booting, setBooting] = useState(true);
  const [view, setView] = useState<View>(() => {
    const hash = window.location.hash.replace("#", "");
    return navItems.some((item) => item.id === hash) ? (hash as View) : "overview";
  });
  const [toast, setToast] = useState<Toast>(null);

  useEffect(() => {
    api.session()
      .then(setSession)
      .catch(() => setSession({ authenticated: false, user: null, workspaces: [], activeWorkspace: null }))
      .finally(() => setBooting(false));
  }, []);

  useEffect(() => {
    if (!session?.authenticated || !window.location.hash.startsWith("#invite=")) return;
    const token = window.location.hash.slice("#invite=".length);
    if (!token) return;
    api.acceptInvitation(decodeURIComponent(token))
      .then(() => api.session())
      .then((next) => {
        setSession(next);
        window.location.hash = "overview";
        setToast({ message: "Convite aceito. Workspace ativado.", tone: "success" });
      })
      .catch((error) => {
        setToast({
          message: error instanceof Error ? error.message : "Convite inválido.",
          tone: "error",
        });
      });
  }, [session?.authenticated]);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    const role = session?.activeWorkspace?.role;
    if (!role) return;
    const allowed = navItems.some(
      (item) => item.id === view && (!item.roles || item.roles.includes(role)),
    );
    if (!allowed) {
      setView("overview");
      window.location.hash = "overview";
    }
  }, [session?.activeWorkspace?.role, view]);

  function navigate(next: View) {
    setView(next);
    window.location.hash = next;
  }

  async function logout() {
    await api.logout().catch(() => undefined);
    setSession({ authenticated: false, user: null, workspaces: [], activeWorkspace: null });
  }

  const notify = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ message, tone });
  }, []);

  const onUnauthorized = useCallback(() => {
    setSession({ authenticated: false, user: null, workspaces: [], activeWorkspace: null });
  }, []);

  if (booting) {
    return <div className="boot-screen"><Logo /><span className="boot-line" /></div>;
  }
  if (recoveryTokens) {
    return (
      <ResetPassword
        tokens={recoveryTokens}
        onCancel={() => setRecoveryTokens(null)}
        onSuccess={(nextSession) => {
          setRecoveryTokens(null);
          setSession(nextSession);
        }}
      />
    );
  }
  if (!session?.authenticated || !session.user) return <Login onSuccess={setSession} />;
  if (window.location.pathname === "/platform-console") {
    return <PlatformConsolePage onLogout={logout} />;
  }
  if (!session.activeWorkspace) {
    return (
      <WorkspaceGate
        session={session}
        onReady={(membership) => setSession({
          ...session,
          workspaces: session.workspaces.some((item) => item.workspace.id === membership.workspace.id)
            ? session.workspaces
            : [...session.workspaces, membership],
          activeWorkspace: membership,
        })}
      />
    );
  }

  const activeMembership = session.activeWorkspace;
  const visibleNavItems = navItems.filter(
    (item) => !item.roles || item.roles.includes(activeMembership.role),
  );

  async function switchWorkspace(workspaceId: string) {
    try {
      const membership = await api.selectWorkspace(workspaceId);
      setSession((current) => current ? { ...current, activeWorkspace: membership } : current);
      setView("overview");
      window.location.hash = "overview";
      notify(`Workspace alterado para ${membership.workspace.name}.`);
    } catch (error) {
      notify(handleApiError(error, onUnauthorized), "error");
    }
  }

  const pageProps = {
    notify,
    onUnauthorized,
  };

  return (
    <div className="app-shell" key={activeMembership.workspace.id}>
      <aside className="sidebar">
        <Logo />
        <label className="workspace-switcher">
          <span>Workspace ativo</span>
          <select
            value={activeMembership.workspace.id}
            onChange={(event) => void switchWorkspace(event.target.value)}
          >
            {session.workspaces.map((membership) => (
              <option value={membership.workspace.id} key={membership.workspace.id}>
                {membership.workspace.name}
              </option>
            ))}
          </select>
          <small>{activeMembership.role}</small>
        </label>
        <nav className="sidebar__nav" aria-label="Navegação principal">
          <span className="sidebar__label">Painel</span>
          {visibleNavItems.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                className={`nav-item ${view === item.id ? "nav-item--active" : ""}`}
                onClick={() => navigate(item.id)}
              >
                <Icon size={18} />
                <span>{item.label}</span>
                {view === item.id && <ChevronRight size={16} className="nav-item__arrow" />}
              </button>
            );
          })}
        </nav>
        <div className="sidebar__automation">
          <div className="sidebar__automation-icon"><MessageCircleMore size={18} /></div>
          <strong>Fluxo SORTEIO</strong>
          <span>Automação pronta para conversar.</span>
        </div>
        <button className="logout-button" onClick={logout}><LogOut size={17} /> Sair</button>
      </aside>

      <div className="mobile-header">
        <Logo compact />
        <strong>{visibleNavItems.find((item) => item.id === view)?.label ?? activeMembership.workspace.name}</strong>
        <button className="icon-button" onClick={logout} aria-label="Sair"><LogOut size={18} /></button>
      </div>

      <main className="main-content">
        {view === "overview" && <OverviewPage {...pageProps} navigate={navigate} />}
        {view === "analytics" && <AnalyticsPage {...pageProps} role={activeMembership.role} />}
        {view === "flows" && <FlowBuilderPage {...pageProps} />}
        {view === "automation" && <AutomationPage {...pageProps} />}
        {view === "leads" && <ContactsPage {...pageProps} />}
        {view === "inbox" && <InboxPage {...pageProps} canManageQuickReplies={["owner", "admin"].includes(activeMembership.role)} />}
        {view === "operations" && <OperationsPage {...pageProps} />}
        {view === "billing" && <BillingPage {...pageProps} role={activeMembership.role} />}
        {view === "governance" && <GovernancePage {...pageProps} role={activeMembership.role} userId={session.user.userId} />}
        {view === "members" && (
          <MembersPage
            {...pageProps}
            currentUserId={session.user.userId}
            currentRole={activeMembership.role}
          />
        )}
        {view === "settings" && (
          <SettingsPage {...pageProps} currentRole={activeMembership.role} />
        )}
      </main>

      <nav className="mobile-nav" aria-label="Navegação móvel">
        {visibleNavItems.map((item) => {
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              className={view === item.id ? "mobile-nav__active" : ""}
              onClick={() => navigate(item.id)}
            >
              <Icon size={20} />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      {toast && <div className={`toast toast--${toast.tone}`} role="status">{toast.message}</div>}
    </div>
  );
}

export function App() {
  const legalMatch = window.location.pathname.match(/^\/legal\/(privacidade|termos|exclusao)\/?$/);
  if (legalMatch) return <LegalPage kind={legalMatch[1] as LegalPageKind} />;
  return <ProductApp />;
}

export function handleApiError(error: unknown, onUnauthorized: () => void) {
  if (error instanceof ApiError && error.status === 401) onUnauthorized();
  return error instanceof Error ? error.message : "Algo deu errado. Tente novamente.";
}
