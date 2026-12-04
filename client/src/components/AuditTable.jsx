function preview(value) {
  if (value == null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export default function AuditTable({ entries, showClan = false }) {
  if (!entries?.length) return <p className="muted">No audit entries match these filters.</p>;
  return (
    <div style={{ overflowX: "auto" }}>
      <table style={{ width: "100%", borderCollapse: "collapse", fontSize: "0.9rem" }}>
        <thead>
          <tr>
            <th style={{ textAlign: "left" }}>When</th>
            {showClan && <th style={{ textAlign: "left" }}>Clan</th>}
            <th style={{ textAlign: "left" }}>Action</th>
            <th style={{ textAlign: "left" }}>Actor</th>
            <th style={{ textAlign: "left" }}>Details</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry) => (
            <tr key={entry.id} style={{ borderTop: "1px solid var(--border)" }}>
              <td style={{ padding: "0.5rem 0.6rem", whiteSpace: "nowrap" }}>
                {new Date(entry.createdAt).toLocaleString()}
              </td>
              {showClan && <td style={{ padding: "0.5rem 0.6rem" }}>{entry.clanId ?? "Instance"}</td>}
              <td style={{ padding: "0.5rem 0.6rem" }}>{entry.action}</td>
              <td style={{ padding: "0.5rem 0.6rem" }}>
                {entry.actorType}
                {entry.actorId != null ? ` #${entry.actorId}` : ""}
              </td>
              <td style={{ padding: "0.5rem 0.6rem" }}>
                {entry.reason && <div>{entry.reason}</div>}
                <div className="muted small">
                  {preview(entry.oldValues)} → {preview(entry.newValues)}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
