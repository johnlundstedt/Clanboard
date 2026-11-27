import { useState } from "react";
import { pairKiosk } from "../api.js";
import Logo from "./Logo.jsx";

export default function KioskPairScreen({ slug, token, onPaired }) {
  const [code, setCode] = useState(token || "");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const value = code.trim();
    if (!value) {
      setError("Enter the pairing code from a clan admin.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await pairKiosk(slug, value);
      await onPaired();
    } catch (err) {
      setError(
        /restricted|suspended|disabled/i.test(err.message)
          ? err.message
          : "This pairing code is invalid, expired, or already used. Ask an admin to regenerate it."
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="login-brand">
        <Logo size={150} />
        <h1>Pair wall display</h1>
        <p className="login-tagline">{slug || "Clanboard"}</p>
      </div>
      <form className="card login-card" onSubmit={submit}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Enter pairing code</h2>
        <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
          Scan the admin's QR code or type the fallback code to pair this display.
        </p>
        <div style={{ display: "grid", gap: "0.6rem" }}>
          <div className="field">
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX-XXXX-XXXX-XXXX-XX"
              autoFocus
            />
          </div>
          {error && (
            <div className="status-banner status-banner--urgent" role="alert">
              {error}
            </div>
          )}
          <button className="primary" type="submit" disabled={busy}>{busy ? "Pairing…" : "Pair display"}</button>
        </div>
      </form>
    </div>
  );
}
