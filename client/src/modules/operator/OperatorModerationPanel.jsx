import { useCallback, useEffect, useState } from "react";
import {
  getGlobalModerationTerms,
  addGlobalModerationTerm,
  removeGlobalModerationTerm,
} from "../../api.js";

export default function OperatorModerationPanel() {
  const [terms, setTerms] = useState([]);
  const [term, setTerm] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setTerms(await getGlobalModerationTerms());
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  async function run(action, message) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      await refresh();
      setNotice(message);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function add(e) {
    e.preventDefault();
    const value = term.trim();
    if (!value) return;
    await run(async () => {
      await addGlobalModerationTerm(value);
      setTerm("");
    }, "Global term added.");
  }

  return (
    <div className="admin-panel">
      <h3>Global language terms</h3>
      <p className="small muted">
        These blocked terms apply to every clan in addition to the built-in
        defaults. Clan allowlists can override them for their own members.
        Existing content is not changed by these settings.
      </p>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      {notice && <div className="status-banner" role="status">{notice}</div>}
      <form className="row wrap" onSubmit={add}>
        <input
          className="grow"
          aria-label="Global term to block"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          placeholder="Term to block across all clans"
        />
        <button type="submit" disabled={busy || !term.trim()}>Add</button>
      </form>
      <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.6rem" }}>
        {terms.map((item) => (
          <div key={item.id} className="row" style={{ justifyContent: "space-between" }}>
            <span>{item.term}</span>
            <button
              type="button"
              className="small danger"
              disabled={busy}
              onClick={() => run(() => removeGlobalModerationTerm(item.id), "Global term removed.")}
            >
              Remove
            </button>
          </div>
        ))}
        {terms.length === 0 && <span className="small muted">No global terms yet.</span>}
      </div>
    </div>
  );
}
