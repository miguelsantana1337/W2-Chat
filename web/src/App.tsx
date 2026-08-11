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

export function App() {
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

export function handleApiError(error: unknown, onUnauthorized: () => void) {
  if (error instanceof ApiError && error.status === 401) onUnauthorized();
  return error instanceof Error ? error.message : "Algo deu errado. Tente novamente.";
}
