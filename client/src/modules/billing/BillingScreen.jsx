import { useCallback, useEffect, useState } from "react";
import {
  getBillingSummary,
  openBillingPortal,
  startCheckout,
  transferOwnership,
} from "../../api.js";

function money(amount, currency) {
  if (typeof amount !== "number") return "—";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency: (currency || "usd").toUpperCase(),
    }).format(amount / 100);
  } catch {
    return `${amount} ${currency || ""}`.trim();
  }
}

function when(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString();
}

export default function BillingScreen({ isAdmin, success, onBack }) {
  const [summary, setSummary] = useState(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [transferTarget, setTransferTarget] = useState("");
  const [transferReason, setTransferReason] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setError("");
    try {
      setSummary(await getBillingSummary());
    } catch (err) {
      setError(err.message);
    }
  }, []);

  useEffect(() => {
    if (isAdmin) void refresh();
  }, [isAdmin, refresh]);

  async function choose(plan) {
    setBusy(true);
    setError("");
    try {
      const session = await startCheckout(plan);
      window.location.assign(session.url);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function manage() {
    setBusy(true);
    setError("");
    try {
      const session = await openBillingPortal();
      window.location.assign(session.url);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function transfer() {
    const targetId = Number(transferTarget);
    if (!Number.isInteger(targetId) || targetId <= 0) return;
    const target = summary?.transfer_targets?.find((m) => m.id === targetId);
    if (!window.confirm(`Transfer ownership to ${target?.name || "this admin"}? They keep their admin access and become the billing contact.`)) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await transferOwnership(targetId, transferReason);
      setTransferTarget("");
      setTransferReason("");
      setNotice(`Ownership transferred to ${result.owner.name}.`);
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (!isAdmin) {
    return (
      <div className="login-wrap">
        <div className="card">
          <h1>Billing</h1>
          <p>Only clan admins can view billing details.</p>
          <button type="button" onClick={onBack}>Back</button>
        </div>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <div className="card billing-card">
        <div className="row">
          <div>
            <h1>Billing</h1>
            <p className="small muted">Plan, price, and payment status for this clan.</p>
          </div>
          <span className="spacer" />
          <button className="small" type="button" onClick={onBack}>Back</button>
        </div>

        {success && (
          <div className="status-banner" role="status">
            <div>
              <strong>Checkout complete</strong>
              <p className="small">The subscription will appear here once Stripe confirms it.</p>
            </div>
          </div>
        )}
        {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
        {notice && <div className="status-banner" role="status">{notice}</div>}
        {!summary && !error && <p className="small muted">Loading billing…</p>}

        {summary && (
          <>
            <div className="billing-status">
              <span className="badge">{summary.status}</span>
              <span className="small muted">
                {summary.plan ? `${summary.plan} plan` : "No paid plan yet"}
              </span>
              {summary.price_overridden && <span className="small muted">Custom price</span>}
            </div>
            <dl className="billing-facts">
              <div><dt>Owner</dt><dd>{summary.owner?.name || "—"}</dd></div>
              <div><dt>Billing email</dt><dd>{summary.billing_email || "—"}</dd></div>
              <div><dt>Verified</dt><dd>{summary.verified ? "Yes" : "No"}</dd></div>
              <div><dt>Trial ends</dt><dd>{when(summary.trial_ends_at)}</dd></div>
              <div><dt>Current period ends</dt><dd>{when(summary.current_period_end)}</dd></div>
            </dl>

            {(summary.transfer_targets || []).length > 0 && (
              <div className="billing-transfer">
                <h2>Transfer ownership</h2>
                <p className="small muted">
                  The recipient must already be an active admin in this clan. The previous
                  owner stays as a member.
                </p>
                <div className="row wrap">
                  <select
                    value={transferTarget}
                    onChange={(e) => setTransferTarget(e.target.value)}
                  >
                    <option value="">Choose an admin</option>
                    {summary.transfer_targets.map((admin) => (
                      <option key={admin.id} value={admin.id}>
                        {admin.name} {admin.email ? `(${admin.email})` : ""}
                      </option>
                    ))}
                  </select>
                  <input
                    placeholder="Reason (optional)"
                    value={transferReason}
                    onChange={(e) => setTransferReason(e.target.value)}
                  />
                  <button className="danger" type="button" disabled={busy || !transferTarget} onClick={transfer}>
                    Transfer ownership
                  </button>
                </div>
              </div>
            )}

            <div className="billing-plans">
              {Object.entries(summary.prices).map(([key, price]) => (
                <div
                  key={key}
                  className={`billing-plan ${summary.plan === key ? "billing-plan--current" : ""}`}
                >
                  <strong>{price.name}</strong>
                  <div className="billing-price">
                    {money(price.amount, price.currency)} <span className="small muted">/ {key}</span>
                  </div>
                  {summary.plan === key ? (
                    <span className="small muted">Current plan</span>
                  ) : (
                    <button type="button" disabled={busy} onClick={() => choose(key)}>
                      Choose {price.name}
                    </button>
                  )}
                </div>
              ))}
            </div>

            <div className="row">
              <button type="button" disabled={busy} onClick={manage}>Update payment details</button>
              <button className="small" type="button" disabled={busy} onClick={refresh}>Refresh</button>
            </div>

            <h2>Invoices</h2>
            {summary.invoices.length === 0 ? (
              <p className="small muted">No invoices yet.</p>
            ) : (
              <div className="billing-invoices">
                {summary.invoices.map((invoice) => (
                  <div className="row" key={invoice.id}>
                    <span>{invoice.number || invoice.id}</span>
                    <span className="small muted">{when(invoice.created)}</span>
                    <span className="badge">{invoice.status || "unknown"}</span>
                    <span>{money(invoice.amount, invoice.currency)}</span>
                    {invoice.hosted_invoice_url && (
                      <a href={invoice.hosted_invoice_url} target="_blank" rel="noreferrer">
                        View
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
