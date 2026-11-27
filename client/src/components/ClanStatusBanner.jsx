import { useState } from "react";
import { resendVerification } from "../api.js";
import { clanStatusNotice } from "../status.js";

export default function ClanStatusBanner({ status, canManageBilling, onManageBilling }) {
  const [resendState, setResendState] = useState("");
  const notice = clanStatusNotice(status);
  if (!notice) return null;

  async function resend() {
    setResendState("Sending…");
    try {
      await resendVerification(status.billing_email);
      setResendState("Verification email sent.");
    } catch (err) {
      setResendState(err.message);
    }
  }

  return (
    <div className={`status-banner ${notice.urgent ? "status-banner--urgent" : ""}`} role="status">
      <div>
        <strong>{notice.title}</strong>
        <p className="small">{notice.message}</p>
        {resendState && <p className="small">{resendState}</p>}
      </div>
      {notice.showResend && (
        <button className="small" type="button" onClick={resend}>
          Resend verification
        </button>
      )}
      {notice.needsBilling && notice.canSelfManageBilling && canManageBilling && (
        <button className="small" type="button" onClick={onManageBilling}>
          Manage billing
        </button>
      )}
      {notice.needsBilling && !(notice.canSelfManageBilling && canManageBilling) && (
        <span className="small">Ask a clan admin to update billing.</span>
      )}
    </div>
  );
}
