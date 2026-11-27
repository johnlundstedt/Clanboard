import { useCallback, useEffect, useState } from "react";
import { getOperatorClan, getOperatorClans, startImpersonation } from "../../api.js";
import OperatorBillingPanel from "./OperatorBillingPanel.jsx";
import OperatorLifecyclePanel from "./OperatorLifecyclePanel.jsx";
import OperatorOverridesPanel from "./OperatorOverridesPanel.jsx";

export default function OperatorClansPanel({ onImpersonated }) {
  const [filters, setFilters] = useState({ query: "", status: "", plan: "" });
  const [rows, setRows] = useState([]);
  const [detail, setDetail] = useState(null);
  const [error, setError] = useState("");
  const [supportReason, setSupportReason] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      setRows(await getOperatorClans(filters));
    } catch (err) {
      setError(err.message);
    }
  }, [filters]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function inspect(clanId) {
    setError("");
    try {
      setDetail(await getOperatorClan(clanId));
    } catch (err) {
      setError(err.message);
    }
  }

  async function impersonate() {
    if (!detail?.clan?.id) return;
    setError("");
    try {
      const result = await startImpersonation(detail.clan.id, { reason: supportReason });
      setSupportReason("");
      onImpersonated?.(result);
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="admin-panel">
      <div className="row">
        <h2>Clans</h2>
        <span className="spacer" />
        <button className="small" type="button" onClick={refresh}>Refresh</button>
      </div>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      <div className="row">
        <input
          placeholder="Search clans or owners"
          value={filters.query}
          onChange={(e) => setFilters({ ...filters, query: e.target.value })}
        />
        <select
          value={filters.status}
          onChange={(e) => setFilters({ ...filters, status: e.target.value })}
        >
          <option value="">Any status</option>
          <option value="trialing">Trialing</option>
          <option value="active">Active</option>
          <option value="past_due">Past due</option>
          <option value="canceled">Canceled</option>
          <option value="suspended">Suspended</option>
          <option value="disabled">Disabled</option>
        </select>
        <select
          value={filters.plan}
          onChange={(e) => setFilters({ ...filters, plan: e.target.value })}
        >
          <option value="">Any plan</option>
          <option value="monthly">Monthly</option>
          <option value="yearly">Yearly</option>
          <option value="none">No plan</option>
        </select>
      </div>
      <div className="billing-invoices">
        {rows.map((row) => (
          <div className="row" key={row.id}>
            <button type="button" onClick={() => inspect(row.id)}>{row.name}</button>
            <span className="small muted">/{row.slug}</span>
            <span className="small muted">{row.owner?.name || "—"}</span>
            <span className="badge">{row.billing_status}</span>
            <span className="small muted">{row.plan}</span>
            <span className="small muted">
              {row.usage.members}/{row.usage.memberQuota} members
            </span>
            <span className="small muted">{row.support_note || ""}</span>
          </div>
        ))}
      </div>
      {detail && (
        <>
          <h3>{detail.clan?.name || `Clan ${detail.clan?.id}`}</h3>
          <p className="small muted">
            {detail.usage.tasks} tasks · {detail.usage.lists} lists ·{" "}
            {detail.usage.calendars}/{detail.usage.calendarQuota} calendars
          </p>
          <div className="row">
            <input
              placeholder="Reason for read-only support view"
              value={supportReason}
              onChange={(e) => setSupportReason(e.target.value)}
            />
            <button type="button" onClick={impersonate}>Open support view</button>
          </div>
          <OperatorBillingPanel clanId={detail.clan.id} />
          <OperatorOverridesPanel
            clanId={detail.clan.id}
            onSaved={() => inspect(detail.clan.id)}
          />
          <OperatorLifecyclePanel
            clanId={detail.clan.id}
            clanName={detail.clan.name}
            onDeleted={() => {
              setDetail(null);
              void refresh();
            }}
          />
        </>
      )}
    </div>
  );
}
