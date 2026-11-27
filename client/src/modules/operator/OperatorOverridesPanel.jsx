import { useState } from "react";
import {
  operatorSetPricing,
  operatorSetQuotas,
  operatorSetStatus,
} from "../../api.js";

export default function OperatorOverridesPanel({ clanId, onSaved }) {
  const [reason, setReason] = useState("");
  const [monthly, setMonthly] = useState("");
  const [yearly, setYearly] = useState("");
  const [status, setStatus] = useState("active");
  const [statusReason, setStatusReason] = useState("");
  const [memberQuota, setMemberQuota] = useState("");
  const [calendarQuota, setCalendarQuota] = useState("");
  const [uploadQuota, setUploadQuota] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function run(action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice("Override saved.");
      if (onSaved) await onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  function number(value) {
    return value === "" ? undefined : Number(value);
  }

  return (
    <div className="admin-panel">
      <h3>Overrides</h3>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      {notice && <div className="status-banner" role="status">{notice}</div>}
      <label>
        Audit reason
        <input value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <div className="row">
        <label>
          Monthly price
          <input type="number" value={monthly} onChange={(e) => setMonthly(e.target.value)} />
        </label>
        <label>
          Yearly price
          <input type="number" value={yearly} onChange={(e) => setYearly(e.target.value)} />
        </label>
        <button
          type="button"
          disabled={busy || !reason || (!monthly && !yearly)}
          onClick={() =>
            run(() =>
              operatorSetPricing(clanId, { reason, monthly: number(monthly), yearly: number(yearly) })
            )
          }
        >
          Save pricing
        </button>
      </div>
      <div className="row">
        <label>
          Status
          <select value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="active">Active</option>
            <option value="suspended">Suspended</option>
            <option value="disabled">Disabled</option>
          </select>
        </label>
        <label>
          Visible reason
          <input value={statusReason} onChange={(e) => setStatusReason(e.target.value)} />
        </label>
        <button
          type="button"
          disabled={busy || !reason}
          onClick={() =>
            run(() => operatorSetStatus(clanId, { reason, operational_status: status, status_reason: statusReason }))
          }
        >
          Save status
        </button>
      </div>
      <div className="row">
        <label>
          Member quota
          <input type="number" value={memberQuota} onChange={(e) => setMemberQuota(e.target.value)} />
        </label>
        <label>
          Calendar quota
          <input type="number" value={calendarQuota} onChange={(e) => setCalendarQuota(e.target.value)} />
        </label>
        <label>
          Upload quota
          <input type="number" value={uploadQuota} onChange={(e) => setUploadQuota(e.target.value)} />
        </label>
        <button
          type="button"
          disabled={busy || !reason || (!memberQuota && !calendarQuota && !uploadQuota)}
          onClick={() =>
            run(() =>
              operatorSetQuotas(clanId, {
                reason,
                member_quota: number(memberQuota),
                calendar_quota: number(calendarQuota),
                upload_quota: number(uploadQuota),
              })
            )
          }
        >
          Save quotas
        </button>
      </div>
    </div>
  );
}
