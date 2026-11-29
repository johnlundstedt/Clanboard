import { clanStatusNotice } from "../status.js";

export default function ClanStatusBanner({ status, canManageBilling, onManageBilling }) {
  const notice = clanStatusNotice(status);
  if (!notice) return null;

  return (
    <div className={`status-banner ${notice.urgent ? "status-banner--urgent" : ""}`} role="status">
      <div>
        <strong>{notice.title}</strong>
        <p className="small">{notice.message}</p>
      </div>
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
