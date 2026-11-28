import { useCallback, useEffect, useState } from "react";
import {
  getClanModerationPolicy,
  addClanAllowTerm,
  removeClanAllowTerm,
  addClanBlockTerm,
  removeClanBlockTerm,
} from "../../api.js";

export default function ModerationPolicyPanel() {
  const [policy, setPolicy] = useState({ allow: [], block: [] });
  const [allowTerm, setAllowTerm] = useState("");
  const [blockTerm, setBlockTerm] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    setPolicy(await getClanModerationPolicy());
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

  async function addAllow(e) {
    e.preventDefault();
    const term = allowTerm.trim();
    if (!term) return;
    await run(async () => {
      await addClanAllowTerm(term);
      setAllowTerm("");
    }, "Allow term added.");
  }

  async function addBlock(e) {
    e.preventDefault();
    const term = blockTerm.trim();
    if (!term) return;
    await run(async () => {
      await addClanBlockTerm(term);
      setBlockTerm("");
    }, "Block term added.");
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <p className="small muted" style={{ margin: 0 }}>
        Allowed terms are exempt from the family-friendly filter in this clan.
        Extra blocked terms apply here in addition to the shared defaults.
        Existing content is not changed by these settings.
      </p>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      {notice && <div className="status-banner" role="status">{notice}</div>}

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Allowed terms</h3>
        <form className="row wrap" onSubmit={addAllow}>
          <input
            className="grow"
            aria-label="Term to allow"
            value={allowTerm}
            onChange={(e) => setAllowTerm(e.target.value)}
            placeholder="Term to allow"
          />
          <button type="submit" disabled={busy || !allowTerm.trim()}>Add</button>
        </form>
        <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.6rem" }}>
          {policy.allow.map((term) => (
            <div key={term.id} className="row" style={{ justifyContent: "space-between" }}>
              <span>{term.term}</span>
              <button
                type="button"
                className="small danger"
                disabled={busy}
                onClick={() => run(() => removeClanAllowTerm(term.id), "Allow term removed.")}
              >
                Remove
              </button>
            </div>
          ))}
          {policy.allow.length === 0 && <span className="small muted">No allow terms yet.</span>}
        </div>
      </div>

      <div className="card">
        <h3 style={{ marginTop: 0 }}>Extra blocked terms</h3>
        <form className="row wrap" onSubmit={addBlock}>
          <input
            className="grow"
            aria-label="Term to block"
            value={blockTerm}
            onChange={(e) => setBlockTerm(e.target.value)}
            placeholder="Term to block"
          />
          <button type="submit" disabled={busy || !blockTerm.trim()}>Add</button>
        </form>
        <div style={{ display: "grid", gap: "0.4rem", marginTop: "0.6rem" }}>
          {policy.block.map((term) => (
            <div key={term.id} className="row" style={{ justifyContent: "space-between" }}>
              <span>{term.term}</span>
              <button
                type="button"
                className="small danger"
                disabled={busy}
                onClick={() => run(() => removeClanBlockTerm(term.id), "Block term removed.")}
              >
                Remove
              </button>
            </div>
          ))}
          {policy.block.length === 0 && <span className="small muted">No extra blocked terms yet.</span>}
        </div>
      </div>
    </div>
  );
}
