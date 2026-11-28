import { useState } from "react";
import { SlidersHorizontal, ListChecks, ShoppingCart, UserCog, Users, Calendar, PartyPopper, History, Monitor, Shield } from "lucide-react";
import BasicSettingsPanel from "./BasicSettingsPanel.jsx";
import HolidaysPanel from "./HolidaysPanel.jsx";
import TasksAdminPanel from "./TasksAdminPanel.jsx";
import ListsAdminPanel from "./ListsAdminPanel.jsx";
import RolesPanel from "./RolesPanel.jsx";
import MembersPanel from "./MembersPanel.jsx";
import AuditPanel from "./AuditPanel.jsx";
import WallDevicesPanel from "./WallDevicesPanel.jsx";
import CalendarAdmin from "../calendar/CalendarAdmin.jsx";
import ModerationPolicyPanel from "./ModerationPolicyPanel.jsx";

const SECTIONS = [
  {
    key: "basic",
    label: "Basic Settings",
    icon: SlidersHorizontal,
    desc: "Clan name, weather units, module toggles, and weather location.",
    component: BasicSettingsPanel,
  },
  {
    key: "holidays",
    label: "Holidays",
    icon: PartyPopper,
    desc: "Define holidays shown with a countdown on the dashboard.",
    component: HolidaysPanel,
  },
  {
    key: "tasks",
    label: "Tasks",
    icon: ListChecks,
    desc: "Task categories, defaults, and the review flag.",
    component: TasksAdminPanel,
  },
  {
    key: "lists",
    label: "Lists",
    icon: ShoppingCart,
    desc: "Automatic removal of checked items after a set time.",
    component: ListsAdminPanel,
  },
  {
    key: "roles",
    label: "Roles",
    icon: UserCog,
    desc: "Named roles and the permissions each member gets per module.",
    component: RolesPanel,
  },
  {
    key: "members",
    label: "Members",
    icon: Users,
    desc: "Add or edit household members, photos, roles, and admin flags.",
    component: MembersPanel,
  },
  {
    key: "wall",
    label: "Wall displays",
    icon: Monitor,
    desc: "Add, pair, rename, regenerate, and revoke wall displays.",
    component: WallDevicesPanel,
  },
  {
    key: "calendar",
    label: "Calendar",
    icon: Calendar,
    desc: "Google Calendar connections (read-only, synced in).",
    component: CalendarAdmin,
  },
  {
    key: "audit",
    label: "Audit",
    icon: History,
    desc: "Read-only log of sensitive changes in this clan.",
    component: AuditPanel,
  },
  {
    key: "moderation",
    label: "Language policy",
    icon: Shield,
    desc: "Allow terms and extra blocked terms for this clan.",
    component: ModerationPolicyPanel,
  },
];

export default function AdminPage({ onSaved, initialSection = null }) {
  const [section, setSection] = useState(initialSection);

  if (section) {
    const meta = SECTIONS.find((s) => s.key === section);
    const Panel = meta.component;
    return (
      <div>
        <div className="row wrap" style={{ marginBottom: "1rem", justifyContent: "space-between" }}>
          <h1 style={{ margin: 0 }}>{meta.label}</h1>
          <button onClick={() => setSection(null)}>← All sections</button>
        </div>
        <Panel onSaved={onSaved} />
      </div>
    );
  }

  return (
    <div>
      <h1 style={{ margin: "0 0 1rem" }}>Admin</h1>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))", gap: "0.9rem" }}>
        {SECTIONS.map(({ key, label, icon: Icon, desc }) => (
          <button
            key={key}
            className="card"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "flex-start",
              gap: "0.6rem",
              textAlign: "left",
              color: "var(--text)",
              cursor: "pointer",
            }}
            onClick={() => setSection(key)}
          >
            <span className="row" style={{ gap: "0.6rem" }}>
              <Icon size={26} style={{ color: "var(--accent)" }} />
              <strong style={{ fontSize: "1.05rem" }}>{label}</strong>
            </span>
            <span className="small muted">{desc}</span>
          </button>
        ))}
      </div>
    </div>
  );
}