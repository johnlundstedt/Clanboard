import { useCallback, useEffect, useState } from "react";
import {
  getHolidays, createHoliday, updateHoliday, deleteHoliday,
  getAdminSettings, setAdminSettings,
} from "../../api.js";
import { IconPicker } from "../../components/IconPicker.jsx";
import { HolidayIcon, autoAssignHolidayIcon, DEFAULT_HOLIDAY_ICON } from "../../components/HolidayIcons.jsx";
import FieldError from "../../components/FieldError.jsx";
import { isModerationError } from "../../moderation.js";
import { useModerationField } from "../../useModeration.js";

function fmtDate(value) {
  const d = new Date(`${value}T12:00:00`);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

export default function HolidaysPanel({ onSaved }) {
  const [holidays, setHolidays] = useState([]);
  const [editing, setEditing] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [lookahead, setLookahead] = useState(45);
  const [savingLookahead, setSavingLookahead] = useState(false);
  const [lookaheadSaved, setLookaheadSaved] = useState(false);

  const refresh = useCallback(async () => {
    const [list, settings] = await Promise.all([getHolidays(), getAdminSettings()]);
    setHolidays(list);
    setLookahead(settings.holiday_lookahead_days ?? 45);
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  async function saveLookahead() {
    setSavingLookahead(true);
    setLookaheadSaved(false);
    try {
      await setAdminSettings({ holiday_lookahead_days: Number(lookahead) });
      await refresh();
      setLookaheadSaved(true);
      onSaved?.();
    } finally {
      setSavingLookahead(false);
    }
  }

  function closeForm() {
    setShowForm(false);
    setEditing(null);
  }

  async function handleSaved() {
    await refresh();
    onSaved?.();
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <div className="row">
        <div className="grow">
          <p className="small muted" style={{ margin: 0 }}>
            Holidays show a countdown on the dashboard next to birthdays. A
            recurring holiday repeats every year on the same month and day; a
            one-off holiday is shown until its date has passed.
          </p>
        </div>
        <button className="primary" onClick={() => { setEditing(null); setShowForm(true); }}>
          + Add holiday
        </button>
      </div>

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Dashboard countdown</h2>
        <div className="row wrap">
          <label className="row small" style={{ gap: "0.4rem" }}>
            Show holidays up to
            <input
              type="number"
              min="1"
              max="3650"
              value={lookahead}
              onChange={(e) => { setLookahead(e.target.value); setLookaheadSaved(false); }}
              style={{ width: 90 }}
            />
            days ahead
          </label>
          <button type="button" onClick={saveLookahead} disabled={savingLookahead}>
            {savingLookahead ? "Saving…" : "Save"}
          </button>
          {lookaheadSaved && <span className="small muted">Saved</span>}
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>
          Holidays further out than this are hidden from the dashboard.
        </p>
      </div>

      {(showForm || editing) && (
        <div className="card">
          <HolidayForm
            key={editing?.id ?? "new"}
            initial={editing}
            onCancel={closeForm}
            onSaved={handleSaved}
          />
        </div>
      )}

      <div className="card">
        <h2 style={{ marginTop: 0, fontSize: "1.1rem" }}>Holidays</h2>
        <div style={{ display: "grid", gap: "0.4rem" }}>
          {holidays.map((h) => (
            <div key={h.id} className="row" style={{ padding: "0.3rem 0" }}>
              <HolidayIcon name={h.name} icon={h.icon} />
              <strong className="grow">{h.name}</strong>
              <span className="small muted">{fmtDate(h.date)}</span>
              <span className={`badge ${h.recurring ? "green" : "amber"}`}>
                {h.recurring ? "every year" : "one-off"}
              </span>
              <button onClick={() => { setEditing(h); setShowForm(false); }}>Edit</button>
            </div>
          ))}
          {holidays.length === 0 && <p className="muted">No holidays defined yet.</p>}
        </div>
      </div>
    </div>
  );
}

function HolidayForm({ initial, onCancel, onSaved }) {
  const [name, setName] = useState(initial?.name ?? "");
  const [date, setDate] = useState(initial?.date ?? "");
  const [recurring, setRecurring] = useState(initial ? !!initial.recurring : true);
  const [icon, setIcon] = useState(initial?.icon ?? null);
  const [error, setError] = useState("");
  const nameModeration = useModerationField("name");

  async function handleSubmit(e) {
    e.preventDefault();
    if (!name.trim() || !date) return;
    try {
      await nameModeration.check(name);
      const payload = { name: name.trim(), date, recurring, icon };
      if (initial) await updateHoliday(initial.id, payload);
      else await createHoliday(payload);
      onCancel();
      onSaved();
    } catch (err) {
      nameModeration.capture(err);
      if (!isModerationError(err)) setError(err.message);
    }
  }

  async function handleDelete() {
    if (!initial) return;
    if (!confirm(`Remove the holiday "${initial.name}"?`)) return;
    await deleteHoliday(initial.id);
    onCancel();
    onSaved();
  }

  return (
    <form onSubmit={handleSubmit} style={{ display: "grid", gap: "0.6rem" }}>
      <h3 style={{ margin: 0 }}>{initial ? `Edit ${initial.name}` : "Add holiday"}</h3>

      <div className="row wrap">
        <input
          value={name}
          onChange={(e) => { setName(e.target.value); nameModeration.setError(""); }}
          onBlur={() => nameModeration.check(name).catch(() => {})}
          placeholder="Holiday name (e.g. Christmas Day)"
          style={{ flex: 2, minWidth: 200 }}
          required
        />
        <input
          type="date"
          value={date}
          onChange={(e) => setDate(e.target.value)}
          style={{ flex: 1, minWidth: 140 }}
          required
        />
      </div>
      <FieldError message={nameModeration.error} />

      <label className="row small">
        <input type="checkbox" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
        <strong>Every year</strong> — repeat on this month and day
      </label>

      <div className="row wrap">
        <IconPicker
          value={icon}
          onChange={setIcon}
          autoIcon={autoAssignHolidayIcon(name) || DEFAULT_HOLIDAY_ICON}
        />
        <span className="small muted">
          Leave on auto to pick an icon from the holiday name.
        </span>
      </div>

      {error && <span className="small" style={{ color: "var(--red)" }}>{error}</span>}

      <div className="row">
        <button className="primary" type="submit">{initial ? "Save" : "Add holiday"}</button>
        <button type="button" onClick={onCancel}>Cancel</button>
        {initial && <button type="button" className="danger" onClick={handleDelete}>Delete holiday</button>}
      </div>
    </form>
  );
}
