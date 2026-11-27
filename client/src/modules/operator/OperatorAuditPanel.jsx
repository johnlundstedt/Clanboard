import { useCallback, useEffect, useState } from "react";
import { getInstanceAudit } from "../../api.js";
import AuditTable from "../../components/AuditTable.jsx";

export default function OperatorAuditPanel() {
  const [filters, setFilters] = useState({ query: "", action: "", limit: "200" });
  const [entries, setEntries] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      setEntries(await getInstanceAudit({ ...filters, limit: Number(filters.limit) }));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    load();
  }, [load]);

  function submit(e) {
    e.preventDefault();
    load();
  }

  return (
    <div>
      <p className="muted">Instance-wide audit trail across every clan. Entries are read-only.</p>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      <form className="row wrap" onSubmit={submit} style={{ margin: "1rem 0" }}>
        <input
          aria-label="Search audit entries"
          placeholder="Search action, reason, actor…"
          value={filters.query}
          onChange={(e) => setFilters({ ...filters, query: e.target.value })}
        />
        <input
          aria-label="Action"
          placeholder="Action"
          value={filters.action}
          onChange={(e) => setFilters({ ...filters, action: e.target.value })}
        />
        <select
          aria-label="Limit"
          value={filters.limit}
          onChange={(e) => setFilters({ ...filters, limit: e.target.value })}
        >
          <option value="50">50</option>
          <option value="200">200</option>
          <option value="1000">1000</option>
        </select>
        <button type="submit" disabled={loading}>{loading ? "Loading…" : "Refresh"}</button>
      </form>
      <AuditTable entries={entries} showClan />
    </div>
  );
}
