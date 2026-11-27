import { useCallback, useEffect, useState } from "react";
import {
  getOperatorBillingSummary,
  operatorCancelSubscription,
  operatorReconcileBilling,
  operatorRefund,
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

export default function OperatorBillingPanel({ clanId }) {
  const [summary, setSummary] = useState(null);
  const [reason, setReason] = useState("");
  const [paymentIntent, setPaymentIntent] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    if (!clanId) return;
    setError("");
    try {
      setSummary(await getOperatorBillingSummary(clanId));
    } catch (err) {
      setError(err.message);
    }
  }, [clanId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  async function run(action) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice("Action recorded.");
      await refresh();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="admin-panel">
      <div className="row">
        <h2>Billing</h2>
        <span className="spacer" />
        <button className="small" type="button" disabled={busy} onClick={refresh}>Refresh</button>
      </div>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      {notice && <div className="status-banner" role="status">{notice}</div>}
      {!summary && !error && <p className="small muted">Loading billing…</p>}
      {summary && (
        <>
          <p className="small muted">
            {summary.clan?.name || `Clan ${clanId}`} · owner {summary.owner?.name || "—"} ·{" "}
            <span className="badge">{summary.status}</span>
          </p>
          <div className="billing-facts">
            <div><dt>Plan</dt><dd>{summary.plan || "none"}</dd></div>
            <div><dt>Monthly</dt><dd>{money(summary.prices.monthly.amount, summary.prices.monthly.currency)}</dd></div>
            <div><dt>Yearly</dt><dd>{money(summary.prices.yearly.amount, summary.prices.yearly.currency)}</dd></div>
            <div><dt>Customer</dt><dd>{summary.provider_ids.customer_id || "—"}</dd></div>
            <div><dt>Subscription</dt><dd>{summary.provider_ids.subscription_id || "—"}</dd></div>
            <div><dt>Support note</dt><dd>{summary.support_note || "—"}</dd></div>
          </div>
          <div className="billing-invoices">
            {summary.invoices.map((invoice) => (
              <div className="row" key={invoice.id}>
                <span>{invoice.number || invoice.id}</span>
                <span className="badge">{invoice.status || "unknown"}</span>
                <span>{money(invoice.amount, invoice.currency)}</span>
              </div>
            ))}
          </div>
          <label>
            Reason
            <input value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <label>
            Payment intent
            <input value={paymentIntent} onChange={(e) => setPaymentIntent(e.target.value)} />
          </label>
          <div className="row">
            <button
              type="button"
              disabled={busy || !reason || !paymentIntent}
              onClick={() =>
                run(() =>
                  operatorRefund(clanId, { reason, payment_intent_id: paymentIntent })
                )
              }
            >
              Refund
            </button>
            <button
              type="button"
              disabled={busy || !reason}
              onClick={() => run(() => operatorCancelSubscription(clanId, { reason }))}
            >
              Cancel subscription
            </button>
            <button
              type="button"
              disabled={busy || !reason}
              onClick={() => run(() => operatorReconcileBilling(clanId, { reason }))}
            >
              Reconcile
            </button>
          </div>
        </>
      )}
    </div>
  );
}
