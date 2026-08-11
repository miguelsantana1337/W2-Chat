import { useCallback, useEffect, useState } from "react";
import {
  ArrowRight,
  Activity,
  BarChart3,
  ChevronRight,
  KeyRound,
  LogOut,
  MessageCircleMore,
  Settings2,
  Sparkles,
  UsersRound,
} from "lucide-react";
import { api, ApiError } from "./api";
import { LeadsPage } from "./components/LeadsPage";
import { OverviewPage } from "./components/OverviewPage";
import { SettingsPage } from "./components/SettingsPage";
import { OperationsPage } from "./components/OperationsPage";

type View = "overview" | "leads" | "operations" | "settings";
type Toast = { message: string; tone: "success" | "error" } | null;

const navItems = [
  { id: "overview" as const, label: "Visão geral", icon: BarChart3 },
  { id: "leads" as const, label: "Leads", icon: UsersRound },
  { id: "operations" as const, label: "Operações", icon: Activity },
  { id: "settings" as const, label: "Configuração", icon: Settings2 },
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

function Login({ onSuccess }: { onSuccess: () => void }) {
  const [apiKey, setApiKey] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setLoading(true);
    setError("");
    try {
      await api.login(apiKey);
      onSuccess();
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
          <div className="login-card__icon"><KeyRound size={22} /></div>
          <span className="eyebrow">Acesso administrativo</span>
          <h2>Bom ter você de volta.</h2>
          <p>Use a chave interna definida na configuração inicial do servidor.</p>
          <label className="field">
            <span>Chave de acesso</span>
            <input
              type="password"
              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="Cole sua chave aqui"
              autoComplete="current-password"
              required
              autoFocus
            />
          </label>
          {error && <div className="form-error" role="alert">{error}</div>}
          <button className="button button--primary button--full" disabled={loading}>
            {loading ? "Verificando…" : "Entrar no painel"}
            {!loading && <ArrowRight size={17} />}
          </button>
          <small className="login-card__help">A sessão expira automaticamente e a chave não fica salva no navegador.</small>
        </form>
      </section>
    </main>
  );
}

export function App() {
  const [authenticated, setAuthenticated] = useState<boolean | null>(null);
  const [view, setView] = useState<View>(() => {
    const hash = window.location.hash.replace("#", "");
    return navItems.some((item) => item.id === hash) ? (hash as View) : "overview";
  });
  const [toast, setToast] = useState<Toast>(null);

  useEffect(() => {
    api.session().then((session) => setAuthenticated(session.authenticated)).catch(() => setAuthenticated(false));
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  function navigate(next: View) {
    setView(next);
    window.location.hash = next;
  }

  async function logout() {
    await api.logout().catch(() => undefined);
    setAuthenticated(false);
  }

  const notify = useCallback((message: string, tone: "success" | "error" = "success") => {
    setToast({ message, tone });
  }, []);

  const onUnauthorized = useCallback(() => setAuthenticated(false), []);

  if (authenticated === null) {
    return <div className="boot-screen"><Logo /><span className="boot-line" /></div>;
  }
  if (!authenticated) return <Login onSuccess={() => setAuthenticated(true)} />;

  const pageProps = {
    notify,
    onUnauthorized,
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Logo />
        <nav className="sidebar__nav" aria-label="Navegação principal">
          <span className="sidebar__label">Painel</span>
          {navItems.map((item) => {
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
        <strong>{navItems.find((item) => item.id === view)?.label}</strong>
        <button className="icon-button" onClick={logout} aria-label="Sair"><LogOut size={18} /></button>
      </div>

      <main className="main-content">
        {view === "overview" && <OverviewPage {...pageProps} navigate={navigate} />}
        {view === "leads" && <LeadsPage {...pageProps} />}
        {view === "operations" && <OperationsPage {...pageProps} />}
        {view === "settings" && <SettingsPage {...pageProps} />}
      </main>

      <nav className="mobile-nav" aria-label="Navegação móvel">
        {navItems.map((item) => {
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
