import { useEffect, useState } from "react";
import {
  anonymizeOperatorClan,
  deleteOperatorClan,
  exportOperatorClan,
  getOperatorClanLifecycle,
} from "../../api.js";

function downloadJson(data, clanId, clanName) {
  const label = String(clanId ?? clanName ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "") || "clan";
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `clanboard-${label}-export.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

export default function OperatorLifecyclePanel({ clanId, clanName, onDeleted }) {
  const [lifecycle, setLifecycle] = useState(null);
  const [reason, setReason] = useState("");
  const [override, setOverride] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    setError("");
    try {
      setLifecycle(await getOperatorClanLifecycle(clanId));
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    void refresh();
  }, [clanId]);

  const canAct = !lifecycle || lifecycle.graceEnded || (override && !!reason.trim());

  async function run(action, success) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await action();
      setReason("");
      setOverride(false);
      setNotice(success);
      await refresh();
      return result;
    } catch (err) {
      setError(err.message);
      return null;
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-panel">
      <h3>Data lifecycle</h3>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      {notice && <div className="status-banner" role="status">{notice}</div>}
      {lifecycle && (
        <p className="small muted">
          Grace {lifecycle.graceDays} days · {lifecycle.graceEnded ? "ended" : `ends ${lifecycle.graceExpiresAt}`}
          {lifecycle.anonymizedAt ? " · anonymized" : ""}
        </p>
      )}
      <label>
        Audit reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label className="row small">
        <input
          type="checkbox"
          checked={override}
          onChange={(e) => setOverride(e.target.checked)}
        />
        Override grace period (requires the audit reason)
      </label>
      <div className="row wrap">
        <button
          type="button"
          disabled={busy || !canAct}
          onClick={async () => {
            const data = await run(
              () => exportOperatorClan(clanId, { reason, override }),
              "Export ready."
            );
            if (data) downloadJson(data, clanId, clanName);
          }}
        >
          Export
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy || !canAct || !reason.trim()}
          onClick={async () => {
            if (!window.confirm("Anonymize all personal data for this clan?")) return;
            await run(
              () => anonymizeOperatorClan(clanId, { reason, override }),
              "Clan data anonymized."
            );
          }}
        >
          Anonymize
        </button>
        <button
          type="button"
          className="danger"
          disabled={busy || !canAct || !reason.trim()}
          onClick={async () => {
            if (!window.confirm(`Permanently delete ${clanName || "this clan"}? This cannot be undone.`)) return;
            const result = await run(
              () => deleteOperatorClan(clanId, { reason, override }),
              "Clan deleted."
            );
            if (result) onDeleted?.();
          }}
        >
          Delete
        </button>
      </div>
    </div>
  );
}
