import { useCallback, useEffect, useRef, useState } from "react";
import { User, Lock, LogOut, Settings } from "lucide-react";
import modules, { getClientModule } from "./modules/index.js";
import {
  acceptInvite,
  checkPublicContent,
  endImpersonation,
  forgotPassword,
  getMe,
  getOperatorSession,
  getTasks,
  login,
  logout,
  operatorLogin,
  setApiSession,
  setPassword,
  signup,
  verifyEmail,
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
import { readClanRoute } from "./router.js";
import { shouldRejectClanRoute } from "./session.js";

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
  const [verifying, setVerifying] = useState(() =>
    ["token", "verify_token"].some((name) => new URLSearchParams(window.location.search).has(name))
  );
  const [verificationDone, setVerificationDone] = useState(false);
  const [verificationError, setVerificationError] = useState("");
  const [kioskUnpaired, setKioskUnpaired] = useState(false);
  const sessionKeyRef = useRef("");
  const sessionKey = user ? `${user.clan_id ?? user.clan_slug}:${user.id}` : "";

  const resetSessionState = useCallback((nextKey) => {
    if (sessionKeyRef.current === nextKey) return;
    sessionKeyRef.current = nextKey;
    setActive(null);
    setTaskTarget(null);
    setMenuOpen(false);
    setView(null);
    setKioskUnpaired(false);
  }, []);

  const navigate = useCallback((path) => {
    window.history.pushState({}, "", path);
    setRoute(readClanRoute());
  }, []);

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
  usePolling("tasks", refreshMyDueCount);
  useEffect(() => {
    if (tasksEnabled) refreshMyDueCount();
  }, [tasksEnabled, refreshMyDueCount]);

  // Mirror the header count to the installed app's icon (PWA Badging API). Only
  // badges once the member can see tasks; cleared on logout/kiosk/disabling.
  useEffect(() => {
    updateAppBadge(tasksEnabled ? myDueCount : 0);
  }, [myDueCount, tasksEnabled]);

  useEffect(() => {
    function onUnauthorized() {
      resetRealtimeCursor();
      setApiSession(null);
      resetSessionState("");
      setUser(null);
      setLoading(false);
    }
    function onImpersonationExpired() {
      resetRealtimeCursor();
      setApiSession(null);
      resetSessionState("");
      setUser(null);
      navigate("/operator");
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
    window.addEventListener("fh:impersonation-expired", onImpersonationExpired);
    window.addEventListener("fh:kiosk-unpaired", onKioskUnpaired);
    window.addEventListener("fh:modules-changed", onModulesChanged);
    window.addEventListener("fh:user-changed", onUserChanged);
    return () => {
      window.removeEventListener("fh:unauthorized", onUnauthorized);
      window.removeEventListener("fh:impersonation-expired", onImpersonationExpired);
      window.removeEventListener("fh:kiosk-unpaired", onKioskUnpaired);
      window.removeEventListener("fh:modules-changed", onModulesChanged);
      window.removeEventListener("fh:user-changed", onUserChanged);
    };
  }, [navigate, resetSessionState]);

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
      resetSessionState(`${me.clan_id ?? me.clan_slug}:${me.id}`);
      resetRealtimeCursor(`${me.clan_slug}:${me.id}`);
      setUser(me);
      const resolved = new Set(me.enabled_modules || []);
      const defaultMod = modules.find((m) => m.default) || modules[0];
      setActive((a) => a || (resolved.has(defaultMod.name)
        ? defaultMod.name
        : modules.find((m) => resolved.has(m.name) && !m.adminOnly)?.name || defaultMod.name));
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

  const landInClan = useCallback((slug) => {
    if (!slug) return;
    window.history.replaceState({}, "", `/c/${encodeURIComponent(slug)}`);
    setRoute(readClanRoute());
  }, []);

  const handleAuthDone = useCallback(
    async (slug) => {
      await loadSession();
      landInClan(slug);
    },
    [loadSession, landInClan]
  );

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token") || params.get("verify_token");
    if (!token) return;
    setVerifying(true);
    verifyEmail(token)
      .then(async () => {
        setVerificationError("");
        setVerificationDone(true);
        window.history.replaceState({}, "", window.location.pathname);
        await loadSession();
      })
      .catch((err) => {
        setVerificationError(err.message);
        setVerificationDone(true);
      })
      .finally(() => setVerifying(false));
  }, [loadSession]);

  useEffect(() => {
    if (shouldRejectClanRoute(user, route)) landInClan(user.clan_slug);
  }, [user, route.slug, landInClan]);

  useEffect(() => {
    if (route.view === "admin" && user?.is_admin) setActive("admin");
  }, [route.view, user?.is_admin]);

  useEffect(() => {
    if (user && route.view === "kiosk" && route.pair) navigate(`/c/${user.clan_slug}/kiosk`);
  }, [user, route.view, route.pair, navigate]);

  // The member's theme follows their account, so it applies to every shell —
  // including the kiosk's — as soon as the session is known. On sign-out the
  // cleanup restores the remembered theme so the login screen isn't left dark
  // by whoever used the device last.
  useEffect(() => {
    if (!user) return;
    return applyTheme(user.theme);
  }, [user?.theme, !!user]);

  if (loading || verifying) {
    return <div className="login-wrap"><div className="card">{verifying ? "Verifying…" : "Loading…"}</div></div>;
  }

  if (!user && verificationDone) {
    return (
      <VerificationDoneScreen
        error={verificationError}
        onContinue={() => {
          setVerificationDone(false);
          setVerificationError("");
          setRoute(readClanRoute());
        }}
      />
    );
  }

  if (!user && route.view === "signup") {
    return (
      <SignupScreen
        slug={route.slug}
        onDone={handleAuthDone}
        onLogin={() => navigate(route.slug ? `/c/${route.slug}/login` : "/")}
      />
    );
  }

  if (!user && route.view === "invite") {
    return <InviteScreen slug={route.slug} token={route.token} onDone={handleAuthDone} />;
  }

  if (!user && route.view === "kiosk" && route.pair) {
    return (
      <KioskPairScreen
        slug={route.slug}
        token={route.token}
        onPaired={async () => {
          await loadSession();
          navigate(`/c/${route.slug}/kiosk`);
        }}
      />
    );
  }

  if (!user && route.view === "operator") {
    return (
      <OperatorScreen
        onImpersonated={async (result) => {
          await loadSession();
          navigate(`/c/${result.clan.slug}/`);
        }}
      />
    );
  }

  if (!user) {
    return (
      <LoginScreen
        slug={route.slug}
        onLogin={async () => {
          await loadSession();
          landInClan(route.slug);
        }}
        onSignup={() => navigate(route.slug ? `/c/${route.slug}/signup` : "/signup")}
      />
    );
  }

  // First sign-in with a temporary password: choose a permanent one before
  // anything else (applies to login-managed members; exempt accounts are never
  // flagged).
  if (user.must_change_password) {
    return <SetPasswordScreen user={user} onDone={loadSession} />;
  }

  if (kioskUnpaired && user.is_kiosk) {
    return (
      <KioskUnpairedScreen
        slug={user.clan_slug}
        onPairAgain={() => {
          setApiSession(null);
          resetSessionState("");
          setUser(null);
          navigate(`/c/${user.clan_slug}/kiosk/pair`);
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
          setApiSession(null);
          resetSessionState("");
          setUser(null);
        }}
      />
    );
  }

  if (route.view === "billing") {
    return (
      <BillingScreen
        isAdmin={!!user.is_admin}
        success={!!route.success}
        onBack={() => navigate(`/c/${user.clan_slug}/`)}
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
              onClick={() => setActive(m.name)}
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
          <span
            className="nav-clan"
            title={`Active clan: ${user.clan_name} (${user.clan_slug}). Log out and sign in to switch clans.`}
          >
            <strong>{user.clan_name}</strong>
            <span className="small muted">/c/{user.clan_slug}</span>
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
                      Active clan: {user.clan_name}. Log out and sign in to switch clans.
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
                      setApiSession(null);
                      resetSessionState("");
                      setUser(null);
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
        {verificationError && (
          <div className="status-banner status-banner--urgent" role="alert">
            <div>
              <strong>Verification failed</strong>
              <p className="small">{verificationError}</p>
            </div>
          </div>
        )}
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
          onManageBilling={() => navigate(`/c/${user.clan_slug}/billing`)}
        />
        {view === "profile" ? (
          <ProfilePage
            user={user}
            onDone={() => setView(null)}
            onSaved={loadSession}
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

function SignupScreen({ slug, onDone, onLogin }) {
  const [clanName, setClanName] = useState("");
  const [clanSlug, setClanSlug] = useState(slug || "");
  const [billingEmail, setBillingEmail] = useState("");
  const [adminName, setAdminName] = useState("");
  const [password, setPassword] = useState("");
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
      const result = await signup({
        clan_name: clanName.trim(),
        slug: clanSlug.trim(),
        billing_email: billingEmail.trim(),
        admin_name: adminName.trim(),
        password,
      });
      await onDone(result.clan.slug);
    } catch (err) {
      clanNameModeration.capture(err);
      adminNameModeration.capture(err);
      if (!isModerationError(err)) setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <ScreenBrand />
      <form className="card login-card" onSubmit={submit}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Create your clan</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          Verify your billing email after signup to start the 30-day trial.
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
          <div className="field"><input value={clanSlug} onChange={(e) => setClanSlug(e.target.value)} placeholder="clan-url" autoComplete="off" /></div>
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
          <PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="new-password" />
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

function InviteScreen({ slug, token, onDone }) {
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
      const result = await acceptInvite({ token, slug, name: name.trim(), password });
      await onDone(result.clan.slug);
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
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Join {slug || "your clan"}</h2>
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

function VerificationDoneScreen({ error, onContinue }) {
  return (
    <div className="login-wrap">
      <ScreenBrand />
      <div className="card login-card">
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>{error ? "Verification problem" : "Email verified"}</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: error ? "var(--red)" : "var(--muted)" }}>
          {error || "Your clan's trial is active. Sign in to continue."}
        </p>
        <button className="primary" type="button" onClick={onContinue}>Continue</button>
      </div>
    </div>
  );
}

function LoginScreen({ onLogin, onSignup, slug }) {
  const [name, setName] = useState("");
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
        await forgotPassword(name.trim(), password, slug);
        setMode("sent");
      } else {
        await login(name.trim(), password, slug);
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
              Enter your name and the email on your account.
            </p>
            <div style={{ display: "grid", gap: "0.6rem" }}>
              <div className="field">
                <User size={18} className="field-icon" />
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoFocus autoComplete="username" />
              </div>
              <div className="field">
                <Lock size={18} className="field-icon" />
                <input type="email" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Email" autoComplete="email" />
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
            <button type="button" className="primary" onClick={() => { setMode("login"); setName(""); setPassword(""); setError(""); }}>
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
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Name" autoFocus autoComplete="username" />
              </div>
              <PasswordInput leftIcon={<Lock size={18} />} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password" autoComplete="current-password" />
              {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
              <button className="primary" type="submit" disabled={busy} style={{ marginBottom: "1.25rem" }}>{busy ? "Signing in…" : "Sign in"}</button>
              <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={() => { setMode("forgot"); setError(""); setPassword(""); }}>
                Forgot password?
              </button>
              <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={onSignup}>
                {slug ? `Create ${slug} clan` : "Create a clan"}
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
        <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={async () => { await logout(); window.dispatchEvent(new Event("fh:unauthorized")); }}>
          Log out
        </button>
      </form>
    </div>
  );
}