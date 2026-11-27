import { useEffect, useState } from "react";
import QRCode from "qrcode";
import {
  createKioskDevice,
  regenerateKioskDevice,
  renameKioskDevice,
  getKioskDevices,
  revokeKioskDevice,
} from "../../api.js";

function when(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value) : date.toLocaleString();
}

function PairingCard({ credential }) {
  const [qr, setQr] = useState("");
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(`${window.location.origin}${credential.pairingUrl}`, {
      width: 220,
      margin: 1,
      color: { dark: "#111827", light: "#ffffff" },
    })
      .then((url) => {
        if (active) setQr(url);
      })
      .catch(() => setQr(""));
    return () => {
      active = false;
    };
  }, [credential.pairingUrl]);

  return (
    <div className="card" style={{ display: "grid", gap: "0.5rem", justifyItems: "start" }}>
      {qr && <img src={qr} alt="Wall display pairing QR code" width={220} height={220} />}
      <div>
        <strong>Pairing URL</strong>
        <div className="small" style={{ overflowWrap: "anywhere" }}>
          {credential.pairingUrl}
        </div>
      </div>
      <div>
        <strong>Fallback code</strong>
        <div className="small">{credential.code}</div>
      </div>
      <span className="small muted">Expires {when(credential.expiresAt)}</span>
    </div>
  );
}

export default function WallDevicesPanel() {
  const [devices, setDevices] = useState([]);
  const [label, setLabel] = useState("");
  const [names, setNames] = useState({});
  const [credentials, setCredentials] = useState({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      setDevices(await getKioskDevices());
    } catch (err) {
      setError(err.message);
    }
  }

  useEffect(() => {
    refresh();
  }, []);

  async function run(action) {
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function add(e) {
    e.preventDefault();
    await run(async () => {
      const created = await createKioskDevice(label.trim());
      setLabel("");
      setCredentials((current) => ({ ...current, [created.device.id]: created.credential }));
      await refresh();
    });
  }

  async function rename(device) {
    await run(async () => {
      const next = names[device.id] ?? device.label;
      await renameKioskDevice(device.id, next);
      await refresh();
    });
  }

  async function regenerate(device) {
    await run(async () => {
      const result = await regenerateKioskDevice(device.id);
      setCredentials((current) => ({ ...current, [device.id]: result.credential }));
      await refresh();
    });
  }

  async function revoke(device) {
    await run(async () => {
      await revokeKioskDevice(device.id);
      setCredentials((current) => {
        const next = { ...current };
        delete next[device.id];
        return next;
      });
      await refresh();
    });
  }

  return (
    <div style={{ display: "grid", gap: "1rem" }}>
      <form className="card" onSubmit={add} style={{ display: "flex", gap: "0.6rem", alignItems: "end" }}>
        <div className="field" style={{ flex: 1 }}>
          <label htmlFor="device-label">New wall display</label>
          <input
            id="device-label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="Kitchen tablet"
            maxLength={80}
          />
        </div>
        <button className="primary" type="submit" disabled={busy || !label.trim()}>Add display</button>
      </form>
      {error && <div className="status-banner status-banner--urgent" role="alert">{error}</div>}
      {devices.length === 0 && <div className="card muted">No wall displays yet.</div>}
      {devices.map((device) => (
        <div className="card" key={device.id} style={{ display: "grid", gap: "0.75rem" }}>
          <div className="row wrap" style={{ justifyContent: "space-between", gap: "0.75rem" }}>
            <div>
              <h3 style={{ margin: 0 }}>{device.label}</h3>
              <div className="small muted">
                {device.status} · paired {when(device.pairedAt)} · last seen {when(device.lastSeenAt)}
              </div>
            </div>
            <div className="row wrap" style={{ gap: "0.4rem" }}>
              <input
                aria-label={`Rename ${device.label}`}
                value={names[device.id] ?? device.label}
                onChange={(e) => setNames((current) => ({ ...current, [device.id]: e.target.value }))}
                maxLength={80}
              />
              <button type="button" onClick={() => rename(device)} disabled={busy}>Rename</button>
              <button type="button" onClick={() => regenerate(device)} disabled={busy}>Regenerate</button>
              <button type="button" onClick={() => revoke(device)} disabled={busy}>Revoke</button>
            </div>
          </div>
          {credentials[device.id] && <PairingCard credential={credentials[device.id]} />}
        </div>
      ))}
    </div>
  );
}
