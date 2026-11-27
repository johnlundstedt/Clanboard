import { useCallback, useEffect, useMemo, useState } from "react";
import { Users, LogOut } from "lucide-react";
import modules, { getClientModule } from "./modules/index.js";
import Avatar from "./components/Avatar.jsx";
import ClanStatusBanner from "./components/ClanStatusBanner.jsx";
import { getModules, getMembers, getTasks, logout } from "./api.js";
import { usePolling } from "./realtime.js";
import useWakeLock from "./useWakeLock.js";
import TitleBar from "./TitleBar.jsx";
import { isFullyDone, isOutstanding, todayStr } from "./modules/tasks/taskUtils.js";
import Logo from "./components/Logo.jsx";

// Wall-display shell (below): left-hand family sidebar (whole family + each
// member's avatar), module nav across the top filtered to the selected member,
// and the selected member's dashboard as the default view.
export default function KioskShell({ user, onLogout }) {
  const [members, setMembers] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [globalEnabled, setGlobalEnabled] = useState(new Set());
  const [selectedId, setSelectedId] = useState(null); // null = whole family
  const [active, setActive] = useState("dashboard");

  // Keep the wall display's screen awake for as long as the kiosk is open.
  useWakeLock(true);

  const refresh = useCallback(async () => {
    const [mods] = await Promise.all([getModules(), getMembers()]);
    setGlobalEnabled(new Set(mods.filter((m) => m.enabled).map((m) => m.name)));
  }, []);

  const refreshMembers = useCallback(async () => {
    setMembers(await getMembers());
  }, []);

  const refreshTasks = useCallback(async () => {
    setTasks(await getTasks());
  }, []);

  usePolling("users", refreshMembers, 30000);
  usePolling("modules", refresh, 30000);
  usePolling("tasks", refreshTasks, 30000);

  useEffect(() => {
    refresh();
    refreshMembers();
    refreshTasks();
  }, [refresh, refreshMembers, refreshTasks]);

  const selected = useMemo(
    () => members.find((m) => m.id === selectedId) || null,
    [members, selectedId]
  );

  // The wall display shows real family members; accounts marked to be hidden
  // (e.g. the admin or the display account itself) are excluded from the sidebar.
  // Ordered oldest (top) to youngest (bottom); no-birthday members go last.
  const sidebarMembers = useMemo(
    () => members
      .filter((m) => !m.system_account && !m.is_kiosk)
      .sort((a, b) => {
        if (!a.birthday && !b.birthday) return 0;
        if (!a.birthday) return 1;
        if (!b.birthday) return -1;
        return a.birthday.localeCompare(b.birthday);
      }),
    [members]
  );

  // The server stamps its canonical "today" on every task row (same day that
  // drives due_at), which all the badge counters below bucket against.
  const today = (tasks[0] && tasks[0].today) || todayStr();

  // Per-member task counters for the sidebar badges: number shows outstanding
  // tasks (no due date, or due today or overdue); green ✓ when everything is
  // fully done; nothing when the member has no assigned tasks (or only tasks
  // due in the future).
  const counts = useMemo(() => {
    const c = {};
    for (const m of sidebarMembers) {
      const mine = tasks.filter((t) => (t.assignees || []).some((a) => a.id === m.id));
      c[m.id] = {
        total: mine.length,
        incomplete: mine.filter((t) => !isFullyDone(t)).length,
        dueCount: mine.filter((t) => isOutstanding(t, today)).length,
      };
    }
    return c;
  }, [tasks, sidebarMembers, today]);

  // Whole-household outstanding-task count for the kiosk header badge.
  const familyDueCount = useMemo(
    () => tasks.filter((t) => isOutstanding(t, today)).length,
    [tasks, today]
  );

  // Modules visible for the selected member, or the globally-enabled set when
  // the whole family is selected. Admin-only modules need an admin selected.
  const visible = useMemo(() => {
    let names;
    if (selected) names = new Set(selected.enabled_modules || []);
    else names = globalEnabled;
    return modules.filter(
      (m) =>
        m.name !== "admin" && // admin settings are reserved for a logged-in user
        names.has(m.name) &&
        (!m.adminOnly || !!selected?.is_admin)
    );
  }, [selected, globalEnabled]);

  // Home is the landing view; keep it reachable even if it ever disappears
  // from the resolved set.
  const nav = useMemo(() => {
    const list = visible.some((m) => m.name === "dashboard")
      ? visible
      : [getClientModule("dashboard"), ...visible].filter(Boolean);
    return list;
  }, [visible]);

  // Whether a target — a member, or the whole family — can open a module.
  function canShow(name, m) {
    const mod = modules.find((x) => x.name === name);
    if (!mod || mod.name === "admin") return false;
    if (m) return new Set(m.enabled_modules || []).has(name) && (!mod.adminOnly || !!m.is_admin);
    return globalEnabled.has(name);
  }

  // Selecting someone normally lands on their first available module, which is
  // their dashboard. Tapping an avatar while already inside a module keeps that
  // module and just retargets it — browsing the Tasks module as one kid and
  // tapping the next stays in Tasks instead of bouncing back to the dashboard —
  // falling back to the default only when they can't open the current module.
  function selectMember(id, { keepModule = false } = {}) {
    setSelectedId(id);
    const m = id ? members.find((x) => x.id === id) : null;
    if (keepModule && canShow(active, m)) return;
    const names = new Set(m?.enabled_modules || []);
    const defaultFor = modules.find(
      (mod) => names.has(mod.name) && (!mod.adminOnly || m?.is_admin)
    );
    setActive(defaultFor?.name || "dashboard");
  }

  // A tap on a member's dashboard row selects that member in the sidebar and
  // opens their Today view on the Tasks module.
  function openMemberTasks(id) {
    selectMember(id);
    setActive("tasks");
  }

  const currentModule = getClientModule(active);

  return (
    <div className="kiosk wco-fill">
      <TitleBar />
      <nav className="nav">
        <span className="title" style={{ display: "inline-flex", alignItems: "center", fontWeight: 800, flex: 1 }}>
          <Logo size={38} />
          <span style={{ whiteSpace: "nowrap" }}><span className="clan">Clan</span><span className="board" style={{ marginLeft: "0.12em" }}>Board</span></span>
        </span>
        <div className="nav-modules">
          {nav.map((m) => (
            <button
              key={m.name}
              className={`navlink ${active === m.name ? "active" : ""}`}
              onClick={() => setActive(m.name)}
              title={m.navLabel}
            >
              {m.icon && <m.icon size={34} />}
              {m.name === "tasks" && familyDueCount > 0 && (
                <span className="nav-badge" title={`${familyDueCount} task${familyDueCount === 1 ? "" : "s"} outstanding across the whole clan`}>{familyDueCount}</span>
              )}
            </button>
          ))}
        </div>
        <span className="nav-actions">
          <span
            className="nav-clan"
            title={`Active clan: ${user.clan_name} (${user.clan_slug})`}
          >
            <strong>{user.clan_name}</strong>
            <span className="small muted">/c/{user.clan_slug}</span>
          </span>
          <button className="navlink" title="Log out" onClick={async () => { await logout(); onLogout(); }}>
            <LogOut size={32} />
          </button>
        </span>
      </nav>

      <ClanStatusBanner status={user.clan_status} canManageBilling={false} />

      <div className="kiosk-body">
        <aside className="kiosk-side">
          <button
            className={`kiosk-family ${!selected ? "active" : ""}`}
            onClick={() => selectMember(null, { keepModule: true })}
            title="Show the whole clan"
          >
            <span className="avatar kiosk-avatar">
              <Users size={28} />
            </span>
            <span className="kiosk-name">Whole Clan</span>
          </button>

          {sidebarMembers.map((m) => (
            <button
              key={m.id}
              className={`kiosk-member ${selectedId === m.id ? "active" : ""}`}
              onClick={() => selectMember(m.id, { keepModule: true })}
              title={m.name}
            >
              <span className="avatar-wrap">
                <Avatar user={m} size="lg" />
                {counts[m.id]?.total > 0 && (
                  counts[m.id].dueCount > 0
                    ? <span className="avatar-badge" title={`${counts[m.id].dueCount} task${counts[m.id].dueCount === 1 ? "" : "s"} outstanding`}>{counts[m.id].dueCount}</span>
                    : counts[m.id].incomplete === 0
                      ? <span className="avatar-badge green" title="All tasks done">✓</span>
                      : null
                )}
              </span>
              <span className="kiosk-name">{m.name}</span>
            </button>
          ))}
        </aside>

        <div className="kiosk-main">
          <main style={{ maxWidth: 1100, margin: "0 auto", padding: "1rem" }}>
            {currentModule?.page ? (
              <currentModule.page user={user} memberId={selectedId} member={selected || undefined} onOpenMemberTasks={openMemberTasks} />
            ) : (
              <div className="card">This module isn't available for {selected?.name || "this view"}.</div>
            )}
          </main>
        </div>
      </div>
    </div>
  );
}