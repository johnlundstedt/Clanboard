import { useCallback, useEffect, useRef, useState } from "react";
import { User, Lock, LogOut, Settings } from "lucide-react";
import modules, { getClientModule } from "./modules/index.js";
import {
  acceptInvite,
  checkPublicContent,
  completeSocialSignup,
  endImpersonation,
  forgotPassword,
  getMe,
  getOperatorSession,
  getSocialPendingSignup,
  getSocialProviders,
  getTasks,
  login,
  logout,
  operatorLogin,
  setApiSession,
  setPassword,
  signup,
  startSocialSignIn,
} from "./api.js";
import { ensureRealtime, haltRealtime, resetRealtimeCursor, usePolling } from "./realtime.js";
import { applyTheme } from "./theme.js";
import { isOutstanding, todayStr } from "./modules/tasks/taskUtils.js";
import { updateAppBadge } from "./pwa.js";
import KioskShell from "./KioskShell.jsx";
import TitleBar from "./TitleBar.jsx";
import Logo from "./components/Logo.jsx";
import Avatar from "./components/Avatar.jsx";
import PasswordInput from "./components/PasswordInput.jsx";
import ClanStatusBanner from "./components/ClanStatusBanner.jsx";
import OnboardingWizard from "./components/OnboardingWizard.jsx";
import KioskPairScreen from "./components/KioskPairScreen.jsx";
import KioskUnpairedScreen from "./components/KioskUnpairedScreen.jsx";
import ProfilePage from "./modules/profile/ProfilePage.jsx";
import BillingScreen from "./modules/billing/BillingScreen.jsx";
import OperatorClansPanel from "./modules/operator/OperatorClansPanel.jsx";
import OperatorAuditPanel from "./modules/operator/OperatorAuditPanel.jsx";
import OperatorModerationPanel from "./modules/operator/OperatorModerationPanel.jsx";
import FieldError from "./components/FieldError.jsx";
import { isModerationError } from "./moderation.js";
import { useModerationField } from "./useModeration.js";
import { appPath, isPublicRoute, readClanRoute } from "./router.js";

export default function App() {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState(null);
  const [myDueCount, setMyDueCount] = useState(0);
  // A dashboard "Today's Tasks" member tap hops to the Tasks module scoped to
  // that member in Today mode; a tap on an unassigned task hops there and opens
  // that task's editor. Cleared once the Tasks page has consumed it so a later
  // direct "Tasks" nav falls back to the logged-in user's default view.
  const [taskTarget, setTaskTarget] = useState(null); // { memberId?, taskId?, mode } | null
  // Header avatar menu, and the member's own settings (photo + theme) opened
  // from it. Settings is a destination rather than a nav module: it has no icon
  // in the module bar and no server-side module entry, since nothing about it is
  // admin-configurable.
  const [menuOpen, setMenuOpen] = useState(false);
  const [view, setView] = useState(null); // null | "profile"
  const [route, setRoute] = useState(readClanRoute);
  const [kioskUnpaired, setKioskUnpaired] = useState(false);
  const sessionKeyRef = useRef("");
  const sessionKey = user ? `${user.clan_id}:${user.id}` : "";

  const resetSessionState = useCallback((nextKey) => {
    if (sessionKeyRef.current === nextKey) return;
    sessionKeyRef.current = nextKey;
    setActive(null);
    setTaskTarget(null);
    setMenuOpen(false);
    setView(null);
    setKioskUnpaired(false);
  }, []);

  // Views navigate with app-relative paths ("/admin"); appPath adds /app.
  const navigate = useCallback((path) => {
    window.history.pushState({}, "", appPath(path));
    setRoute(readClanRoute());
  }, []);

  // Every way a session ends goes through here. With a target, the URL is
  // replaced (not pushed) so Back can't return to a page that needed the old
  // session; without one, the visitor stays where they are.
  const endSession = useCallback((target) => {
    haltRealtime();
    resetRealtimeCursor();
    setApiSession(null);
    resetSessionState("");
    setUser(null);
    setLoading(false);
    if (target) {
      window.history.replaceState({}, "", appPath(target));
      setRoute(readClanRoute());
    }
  }, [resetSessionState]);

  const tasksEnabled = !!user && !user.is_kiosk && (user.enabled_modules || []).includes("tasks");

  const refreshMyDueCount = useCallback(async () => {
    try {
      const mine = await getTasks();
      const today = (mine[0] && mine[0].today) || todayStr();
      setMyDueCount(
        mine.filter(
          (t) =>
            (t.assignees || []).some((a) => a.id === user?.id) &&
            isOutstanding(t, today)
        ).length
      );
    } catch {
      /* not signed in / tasks unavailable — keep whatever we had */
    }
  }, [user]);

  // Keep the header count fresh: subscribe to the tasks change bus (same
  // shared realtime poller the pages use), but only once the member can see
  // tasks.
  usePolling(tasksEnabled ? "tasks" : [], refreshMyDueCount);
  useEffect(() => {
    if (tasksEnabled) refreshMyDueCount();
  }, [tasksEnabled, refreshMyDueCount]);

  // Mirror the header count to the installed app's icon (PWA Badging API). Only
  // badges once the member can see tasks; cleared on logout/kiosk/disabling.
  useEffect(() => {
    updateAppBadge(tasksEnabled ? myDueCount : 0);
  }, [myDueCount, tasksEnabled]);

  useEffect(() => {
    // A 401 on a page a signed-out visitor may use (an invitation, signup,
    // kiosk pairing, ...) is expected and must not bounce them to the login
    // form; anywhere else it means the session is gone.
    function onUnauthorized() {
      endSession(isPublicRoute(readClanRoute()) ? null : "/login");
    }
    function onLoggedOut() {
      endSession("/login");
    }
    function onImpersonationExpired() {
      endSession("/operator");
    }
    function onKioskUnpaired() {
      haltRealtime();
      setKioskUnpaired(true);
    }
    function onModulesChanged() {
      loadSession();
    }
    function onUserChanged() {
      loadSession();
    }
    window.addEventListener("fh:unauthorized", onUnauthorized);
    window.addEventListener("fh:logged-out", onLoggedOut);
    window.addEventListener("fh:impersonation-expired", onImpersonationExpired);
    window.addEventListener("fh:kiosk-unpaired", onKioskUnpaired);
    window.addEventListener("fh:modules-changed", onModulesChanged);
    window.addEventListener("fh:user-changed", onUserChanged);
    return () => {
      window.removeEventListener("fh:unauthorized", onUnauthorized);
      window.removeEventListener("fh:logged-out", onLoggedOut);
      window.removeEventListener("fh:impersonation-expired", onImpersonationExpired);
      window.removeEventListener("fh:kiosk-unpaired", onKioskUnpaired);
      window.removeEventListener("fh:modules-changed", onModulesChanged);
      window.removeEventListener("fh:user-changed", onUserChanged);
    };
  }, [endSession]);

  // Escape closes the avatar menu, like the item pickers elsewhere. Listening
  // on the window (rather than on the menu) means it works without the menu
  // holding focus.
  useEffect(() => {
    if (!menuOpen) return;
    function onKey(e) {
      if (e.key === "Escape") setMenuOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);

  const loadSession = useCallback(async () => {
    try {
      const me = await getMe();
      setApiSession(me);
      resetSessionState(`${me.clan_id}:${me.id}`);
      resetRealtimeCursor(`${me.clan_id}:${me.id}`);
      setUser(me);
      const resolved = new Set(me.enabled_modules || []);
      const defaultMod = modules.find((m) => m.default) || modules[0];
      setActive((a) => a || (resolved.has(defaultMod.name)
        ? defaultMod.name
        : modules.find((m) => resolved.has(m.name) && !m.adminOnly)?.name || defaultMod.name));
      return me;
    } catch {
      setApiSession(null);
      resetSessionState("");
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, [resetSessionState]);

  useEffect(() => {
    loadSession();
    ensureRealtime();
  }, [loadSession]);

  useEffect(() => {
    const onPopState = () => setRoute(readClanRoute());
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  const handleAuthDone = useCallback(async () => {
    const me = await loadSession();
    navigate(me?.onboarding_required ? "/onboarding" : "/");
  }, [loadSession, navigate]);

  const handlePasswordChanged = useCallback(async () => {
    const me = await loadSession();
    navigate(me?.onboarding_required ? "/onboarding" : "/");
  }, [loadSession, navigate]);

  const handleOnboardingDone = useCallback(async () => {
    await loadSession();
    navigate("/");
  }, [loadSession, navigate]);

  useEffect(() => {
    if (route.view === "admin" && user?.is_admin) setActive("admin");
  }, [route.view, user?.is_admin]);

  useEffect(() => {
    if (!user || user.must_change_password) return;
    if (user.onboarding_required && route.view !== "onboarding") navigate("/onboarding");
    if (!user.onboarding_required && route.view === "onboarding") navigate("/");
  }, [user?.must_change_password, user?.onboarding_required, route.view, navigate]);

  useEffect(() => {
    if (user && route.view === "kiosk" && route.pair) navigate("/kiosk");
  }, [user, route.view, route.pair, navigate]);

  // The member's theme follows their account, so it applies to every shell —
  // including the kiosk's — as soon as the session is known. On sign-out the
  // cleanup restores the remembered theme so the login screen isn't left dark
  // by whoever used the device last.
  useEffect(() => {
    if (!user) return;
    return applyTheme(user.theme);
  }, [user?.theme, !!user]);

  if (loading) {
    return <div className="login-wrap"><div className="card">Loading…</div></div>;
  }

  if (route.view === "notfound") {
    return <NotFoundScreen onHome={() => navigate("/")} />;
  }

  if (!user && route.view === "signup") {
    return <SignupScreen onLogin={() => navigate("/login")} />;
  }

  if (!user && route.view === "social-signup") {
    return (
      <SocialSignupScreen
        onDone={handleAuthDone}
        onCancel={() => navigate("/login")}
      />
    );
  }

  if (!user && route.view === "invite") {
    return <InviteScreen token={route.token} onDone={handleAuthDone} />;
  }

  if (!user && route.view === "kiosk" && route.pair) {
    return (
      <KioskPairScreen
        token={route.token}
        onPaired={async () => {
          await loadSession();
          navigate("/kiosk");
        }}
      />
    );
  }

  if (!user && route.view === "operator") {
    return (
      <OperatorScreen
        onImpersonated={async () => {
          await loadSession();
          navigate("/");
        }}
      />
    );
  }

  if (!user) {
    return (
      <LoginScreen
        onLogin={handleAuthDone}
        onSignup={() => navigate("/signup")}
      />
    );
  }

  // First sign-in with a temporary password: choose a permanent one before
  // anything else (applies to login-managed members; exempt accounts are never
  // flagged).
  if (user.must_change_password) {
    return <SetPasswordScreen user={user} onDone={handlePasswordChanged} />;
  }

  if (user.onboarding_required || route.view === "onboarding") {
    return <OnboardingWizard user={user} onDone={handleOnboardingDone} />;
  }

  if (kioskUnpaired && user.is_kiosk) {
    return (
      <KioskUnpairedScreen
        onPairAgain={() => {
          setApiSession(null);
          resetSessionState("");
          setUser(null);
          navigate("/kiosk/pair");
        }}
      />
    );
  }

  // Wall-display account: the whole-household kiosk shell with the family sidebar
  if (user.is_kiosk) {
    return (
      <KioskShell
        user={user}
        onLogout={async () => {
          await logout();
          endSession("/login");
        }}
      />
    );
  }

  if (route.view === "billing") {
    return (
      <BillingScreen
        isAdmin={!!user.is_admin}
        success={!!route.success}
        onBack={() => navigate("/")}
      />
    );
  }

  // Regular logins: nav is scoped to the modules the admin enabled for this member
  const userMods = new Set(user.enabled_modules || []);
  const visible = modules.filter(
    (m) => userMods.has(m.name) && (!m.adminOnly || user.is_admin)
  );
  const currentModule = getClientModule(route.view === "admin" && user.is_admin ? "admin" : active);
  const Page = currentModule?.page;

  function openMemberTasks(memberId) {
    setTaskTarget({ memberId, mode: "today" });
    setActive("tasks");
  }

  function openTask(taskId) {
    setTaskTarget({ taskId, mode: "all" });
    setActive("tasks");
  }

  return (
    <div className="wco-fill">
      <TitleBar />
      <nav className="nav">
        <span className="title" style={{ display: "inline-flex", alignItems: "center", fontWeight: 800, flex: 1 }}>
          <Logo size={38} />
          <span style={{ whiteSpace: "nowrap" }}><span className="clan">Clan</span><span className="board" style={{ marginLeft: "0.12em" }}>Board</span></span>
        </span>
        <div className="nav-modules">
          {visible.map((m) => (
            <button
              key={m.name}
              className={`navlink ${active === m.name ? "active" : ""}`}
              onClick={() => {
                setActive(m.name);
                navigate(m.name === "admin" ? "/admin" : "/");
              }}
              title={m.navLabel}
            >
              {m.icon && <m.icon size={34} />}
              {m.name === "tasks" && myDueCount > 0 && (
                <span className="nav-badge" title={`${myDueCount} task${myDueCount === 1 ? "" : "s"} of yours due today or overdue`}>{myDueCount}</span>
              )}
            </button>
          ))}
        </div>
        <span className="nav-actions">
          <span className="nav-clan" title={`${user.name} — ${user.clan_name}`}>
            <strong>{user.name}</strong>
            <span className="small muted">{user.clan_name}</span>
          </span>
          <span className="nav-user">
            <button
              className="nav-avatar-btn"
              aria-haspopup="menu"
              aria-expanded={menuOpen}
              aria-label={`${user.name} — account menu`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => setMenuOpen((open) => !open)}
            >
              <Avatar user={user} />
            </button>
            {menuOpen && (
              <>
                <div
                  style={{ position: "fixed", inset: 0, zIndex: 40 }}
                  onClick={() => setMenuOpen(false)}
                />
                  <div className="card list-menu profile-menu" role="menu">
                    <div className="small muted" style={{ padding: "0.4rem 0.6rem" }}>
                      Active clan: {user.clan_name}.
                    </div>
                    <div style={{ borderTop: "1px solid var(--border)", margin: "0.25rem 0" }} />
                    <button
                      type="button"
                      onClick={() => { setMenuOpen(false); setView("profile"); }}
                    >
                    <Settings size={16} /> Settings
                  </button>
                  <div style={{ borderTop: "1px solid var(--border)", margin: "0.25rem 0" }} />
                  <button
                    type="button"
                    onClick={async () => {
                      setMenuOpen(false);
                      await logout();
                      endSession("/login");
                    }}
                  >
                    <LogOut size={16} /> Log out
                  </button>
                </div>
              </>
            )}
          </span>
        </span>
      </nav>

      <main style={{ maxWidth: 1100, margin: "0 auto", padding: "1rem" }}>
        <ImpersonationBanner
          impersonation={user.impersonation}
          onEnded={async () => {
            await loadSession();
            navigate("/operator");
          }}
        />
        <ClanStatusBanner
          status={user.clan_status}
          canManageBilling={!!user.is_admin}
          onManageBilling={() => navigate("/billing")}
        />
        {view === "profile" || route.view === "profile" ? (
          <ProfilePage
            user={user}
            onDone={() => { setView(null); navigate("/"); }}
            onSaved={loadSession}
            socialLinked={!!route.socialLinked}
          />
        ) : Page ? (
          <Page
            key={`${sessionKey}:${active}`}
            user={user}
            taskTarget={taskTarget}
            onOpenMemberTasks={openMemberTasks}
            onOpenTask={openTask}
            onTaskTargetConsumed={() => setTaskTarget(null)}
            initialSection={route.view === "admin" ? route.section : undefined}
          />
        ) : (
          <div className="card">This module isn't available.</div>
        )}
      </main>
    </div>
  );
}

function ImpersonationBanner({ impersonation, onEnded }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (!impersonation?.active) return null;

  async function end() {
    const reason = window.prompt("Reason for ending the support view?", "Support review complete");
    if (!reason?.trim()) return;
    setBusy(true);
    setError("");
    try {
      await endImpersonation({ reason: reason.trim() });
      await onEnded();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="status-banner status-banner--urgent" role="alert">
      <div className="grow">
        <strong>Operator support view — read-only</strong>
        <p className="small" style={{ margin: 0 }}>
          {impersonation.operator_username} is viewing this clan as a support user. Changes are disabled.
          Session ends {new Date(impersonation.expires_at).toLocaleString()}.
        </p>
        {error && <p className="small">{error}</p>}
      </div>
      <button type="button" disabled={busy} onClick={end}>{busy ? "Ending…" : "End support view"}</button>
    </div>
  );
}

function OperatorScreen({ onImpersonated }) {
  const [operator, setOperator] = useState(null);
  const [section, setSection] = useState("clans");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    getOperatorSession()
      .then((result) => { if (live) setOperator(result.operator); })
      .catch(() => { if (live) setOperator(null); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await operatorLogin(username.trim(), password);
      setOperator(result.operator);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <div className="login-wrap"><div className="card">Loading…</div></div>;

  if (!operator) {
    return (
      <div className="login-wrap">
        <form className="card login-card" onSubmit={submit}>
          <h1>Operator login</h1>
          <p className="muted small">Instance support access</p>
          {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
          <div className="form-field">
            <label htmlFor="operator-username">Username</label>
            <input id="operator-username" value={username} onChange={(e) => setUsername(e.target.value)} autoComplete="username" required />
          </div>
          <div className="form-field">
            <label htmlFor="operator-password">Password</label>
            <PasswordInput id="operator-password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          </div>
          <button className="primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
      </div>
    );
  }

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "1rem" }}>
      <div className="row">
        <h1 style={{ fontSize: "1.4rem" }}>Instance operations</h1>
        <span className="spacer" />
        <span className="small muted">Signed in as {operator.username}</span>
      </div>
      <div className="row wrap" style={{ marginBottom: "1rem" }}>
        <button className={section === "clans" ? "primary" : ""} onClick={() => setSection("clans")}>Clans</button>
        <button className={section === "audit" ? "primary" : ""} onClick={() => setSection("audit")}>Audit</button>
        <button className={section === "terms" ? "primary" : ""} onClick={() => setSection("terms")}>Language terms</button>
      </div>
      {section === "clans" ? (
        <OperatorClansPanel onImpersonated={onImpersonated} />
      ) : section === "terms" ? (
        <OperatorModerationPanel />
      ) : (
        <OperatorAuditPanel />
      )}
    </div>
  );
}

function ScreenBrand() {
  return (
    <div className="login-brand">
      <Logo size={150} />
      <h1><span className="clan">Clan</span> <span className="board">Board</span></h1>
      <p className="login-tagline">Clan life, organized.</p>
    </div>
  );
}

const SOCIAL_PROVIDER_LABELS = { google: "Google", microsoft: "Microsoft" };

function SocialSignInButtons({ disabled }) {
  const [providers, setProviders] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    getSocialProviders()
      .then((data) => {
        if (active) setProviders(Array.isArray(data?.providers) ? data.providers : []);
      })
      .catch(() => {
        if (active) setError("Social sign-in is unavailable right now.");
      });
    return () => { active = false; };
  }, []);

  function start(provider) {
    setError("");
    try {
      startSocialSignIn(provider);
    } catch {
      setError("We couldn't start social sign-in. Please try again.");
    }
  }

  if (!providers.length) {
    return error ? <p className="small social-error" role="alert">{error}</p> : null;
  }

  return (
    <div className="social-buttons">
      {providers.map((provider) => (
        <button
          key={provider.id}
          type="button"
          className="social-button"
          disabled={disabled}
          onClick={() => start(provider.id)}
        >
          Continue with {SOCIAL_PROVIDER_LABELS[provider.id] ?? provider.label}
        </button>
      ))}
      {error && <p className="small social-error" role="alert">{error}</p>}
    </div>
  );
}

function NotFoundScreen({ onHome }) {
  return (
    <div className="login-wrap">
      <ScreenBrand />
      <div className="card login-card">
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Page not found</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          That page doesn't exist.
        </p>
        <button className="primary" type="button" onClick={onHome}>Go to Clan Board</button>
      </div>
    </div>
  );
}

function SignupScreen({ onLogin }) {
  const [clanName, setClanName] = useState("");
  const [billingEmail, setBillingEmail] = useState("");
  const [adminName, setAdminName] = useState("");
  const [createdEmail, setCreatedEmail] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const clanNameModeration = useModerationField("clan_name", checkPublicContent);
  const adminNameModeration = useModerationField("admin_name", checkPublicContent);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await clanNameModeration.check(clanName);
      await adminNameModeration.check(adminName);
      await signup({
        clan_name: clanName.trim(),
        billing_email: billingEmail.trim(),
        admin_name: adminName.trim(),
      });
      setCreatedEmail(billingEmail.trim());
    } catch (err) {
      clanNameModeration.capture(err);
      adminNameModeration.capture(err);
      if (!isModerationError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (createdEmail) {
    return (
      <div className="login-wrap">
        <ScreenBrand />
        <div className="card login-card">
          <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Check your email</h2>
          <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
            We sent a temporary password to {createdEmail}. Your clan's 30-day trial starts when you first sign in.
          </p>
          <button className="primary" type="button" onClick={onLogin}>Go to sign in</button>
        </div>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <ScreenBrand />
      <form className="card login-card" onSubmit={submit}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Create your clan</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          We'll email a temporary password. Your 30-day trial starts when you first sign in.
        </p>
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <div className="field">
            <input
              value={clanName}
              onChange={(e) => { setClanName(e.target.value); clanNameModeration.setError(""); }}
              onBlur={() => clanNameModeration.check(clanName).catch(() => {})}
              placeholder="Clan name"
              autoFocus
            />
            <FieldError message={clanNameModeration.error} />
          </div>
          <div className="field"><input type="email" value={billingEmail} onChange={(e) => setBillingEmail(e.target.value)} placeholder="Billing email" autoComplete="email" /></div>
          <div className="field">
            <input
              value={adminName}
              onChange={(e) => { setAdminName(e.target.value); adminNameModeration.setError(""); }}
              onBlur={() => adminNameModeration.check(adminName).catch(() => {})}
              placeholder="Your name"
              autoComplete="name"
            />
            <FieldError message={adminNameModeration.error} />
          </div>
          <SocialSignInButtons disabled={busy} />
          {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
          <button className="primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create clan"}</button>
          <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={onLogin}>
            Already have an account? Sign in
          </button>
        </div>
      </form>
    </div>
  );
}

function SocialSignupScreen({ onDone, onCancel }) {
  const [pending, setPending] = useState(null);
  const [clanName, setClanName] = useState("");
  const [adminName, setAdminName] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const clanNameModeration = useModerationField("clan_name", checkPublicContent);
  const adminNameModeration = useModerationField("admin_name", checkPublicContent);

  useEffect(() => {
    let active = true;
    getSocialPendingSignup()
      .then((data) => {
        if (!active) return;
        setPending(data);
        const name = typeof data.name === "string" ? data.name.trim() : "";
        const fallback = data.email.split("@")[0] || "New";
        setAdminName(name);
        setClanName(name ? `${name}'s Clan` : `${fallback}'s Clan`);
      })
      .catch((err) => {
        if (active) setError(err.message);
      });
    return () => { active = false; };
  }, []);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await clanNameModeration.check(clanName);
      await adminNameModeration.check(adminName);
      await completeSocialSignup({
        clan_name: clanName.trim(),
        admin_name: adminName.trim(),
      });
      await onDone();
    } catch (err) {
      clanNameModeration.capture(err);
      adminNameModeration.capture(err);
      if (!isModerationError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  const providerLabel = pending
    ? SOCIAL_PROVIDER_LABELS[pending.provider] ?? pending.provider
    : "";

  return (
    <div className="login-wrap">
      <ScreenBrand />
      <form className="card login-card" onSubmit={submit}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Finish creating your clan</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          {providerLabel ? `Signed in with ${providerLabel}. ` : ""}Confirm your details to start your 30-day trial.
        </p>
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <div className="field">
            <input value={pending?.email ?? ""} readOnly aria-label="Verified email" />
          </div>
          <div className="field">
            <input
              value={clanName}
              onChange={(e) => { setClanName(e.target.value); clanNameModeration.setError(""); }}
              onBlur={() => clanNameModeration.check(clanName).catch(() => {})}
              placeholder="Clan name"
              autoFocus
            />
            <FieldError message={clanNameModeration.error} />
          </div>
          <div className="field">
            <input
              value={adminName}
              onChange={(e) => { setAdminName(e.target.value); adminNameModeration.setError(""); }}
              onBlur={() => adminNameModeration.check(adminName).catch(() => {})}
              placeholder="Your name"
              autoComplete="name"
            />
            <FieldError message={adminNameModeration.error} />
          </div>
          {error && <p className="small" role="alert" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
          <button className="primary" type="submit" disabled={busy || !pending}>{busy ? "Creating…" : "Create clan"}</button>
          <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={onCancel}>
            Cancel and sign in another way
          </button>
        </div>
      </form>
    </div>
  );
}

function InviteScreen({ token, onDone }) {
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const nameModeration = useModerationField("name", checkPublicContent);

  async function submit(e) {
    e.preventDefault();
    if (!token) {
      setError("This invitation link is missing its token.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await nameModeration.check(name);
      await acceptInvite({ token, name: name.trim(), password });
      await onDone();
    } catch (err) {
      nameModeration.capture(err);
      if (!isModerationError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <ScreenBrand />
      <form className="card login-card" onSubmit={submit}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Join your clan</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          Choose your name and password to accept the invitation.
        </p>
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <div className="field">
            <input
              value={name}
              onChange={(e) => { setName(e.target.value); nameModeration.setError(""); }}
              onBlur={() => nameModeration.check(name).catch(() => {})}
              placeholder="Your name"
              autoFocus
              autoComplete="name"
            />
            <FieldError message={nameModeration.error} />
          </div>
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="new-password" />
          {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
          <button className="primary" type="submit" disabled={busy || !token}>{busy ? "Joining…" : "Accept invitation"}</button>
        </div>
      </form>
    </div>
  );
}

function LoginScreen({ onLogin, onSignup }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState("login");

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "forgot") {
        await forgotPassword(email.trim());
        setMode("sent");
      } else {
        await login(email.trim(), password);
        await onLogin();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-brand">
        <Logo size={150} />
        <h1><span className="clan">Clan</span> <span className="board">Board</span></h1>
        <p className="login-tagline">Clan life, organized.</p>
      </div>
      <form className="card login-card" onSubmit={submit}>
        {mode === "forgot" ? (
          <>
            <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Reset password</h2>
            <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
              Enter the email on your account.
            </p>
            <div style={{ display: "grid", gap: "0.6rem" }}>
              <div className="field">
                <User size={18} className="field-icon" />
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoFocus autoComplete="email" />
              </div>
              {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
              <button className="primary" type="submit" disabled={busy}>{busy ? "Sending…" : "Email me a temporary password"}</button>
              <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={() => { setMode("login"); setError(""); }}>
                Back to sign in
              </button>
            </div>
          </>
        ) : mode === "sent" ? (
          <>
            <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Check your email</h2>
            <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
              If a matching account exists, a temporary password is on its way. Use it to sign in, then choose a new password.
            </p>
            <button type="button" className="primary" onClick={() => { setMode("login"); setEmail(""); setPassword(""); setError(""); }}>
              Back to sign in
            </button>
          </>
        ) : (
          <>
            <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Welcome</h2>
            <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>Sign in to your Clan Board account</p>
            <div style={{ display: "grid", gap: "0.6rem" }}>
              <div className="field">
                <User size={18} className="field-icon" />
                <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" autoFocus autoComplete="email" />
              </div>
              <PasswordInput leftIcon={<Lock size={18} />} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="current-password" />
              <SocialSignInButtons disabled={busy} />
              {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
              <button className="primary" type="submit" disabled={busy} style={{ marginBottom: "1.25rem" }}>{busy ? "Signing in…" : "Sign in"}</button>
              <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={() => { setMode("forgot"); setError(""); setPassword(""); }}>
                Forgot password?
              </button>
              <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={onSignup}>
                Create a clan
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}

function SetPasswordScreen({ user, onDone }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    setError("");
    if (next !== confirm) {
      setError("Passwords don't match");
      return;
    }
    setBusy(true);
    try {
      await setPassword(current, next);
      await onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-brand">
        <Logo size={150} />
        <h1><span className="clan">Clan</span> <span className="board">Board</span></h1>
        <p className="login-tagline">Clan life, organized.</p>
      </div>
      <form className="card login-card" onSubmit={submit}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Hi {user.name}, pick a new password</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          At least 8 characters, with an uppercase letter, a lowercase letter, and a symbol.
        </p>
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <PasswordInput leftIcon={<Lock size={18} />} value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Temporary password" autoFocus autoComplete="current-password" />
          <PasswordInput leftIcon={<Lock size={18} />} value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password" autoComplete="new-password" />
          <PasswordInput leftIcon={<Lock size={18} />} value={confirm} onChange={(e) => setConfirm(e.target.value)} placeholder="Repeat new password" autoComplete="new-password" />
          {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
          <button className="primary" type="submit" disabled={busy} style={{ marginBottom: "1.25rem" }}>{busy ? "Saving…" : "Save new password"}</button>
        </div>
        <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={async () => { await logout(); window.dispatchEvent(new Event("fh:logged-out")); }}>
          Log out
        </button>
      </form>
    </div>
  );
}