import { useEffect, useState } from "react";
import QRCode from "qrcode";
import { completeOnboarding } from "../api.js";
import Logo from "./Logo.jsx";
import FieldError from "./FieldError.jsx";

const ROLES = ["Parent", "Older Kids", "Younger Kids"];

function blankMember() {
  return {
    id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name: "",
    role: "Parent",
    birthday: "",
    login_enabled: false,
    email: "",
  };
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function validateMembers(members, ownerEmail) {
  const errors = {};
  const seen = new Set([normalizeEmail(ownerEmail)]);
  members.forEach((member, index) => {
    const row = {};
    if (!member.name.trim()) row.name = "Name is required";
    if (!ROLES.includes(member.role)) row.role = "Choose a family role";
    if (member.birthday && !/^\d{4}-\d{2}-\d{2}$/.test(member.birthday)) {
      row.birthday = "Use YYYY-MM-DD";
    }
    if (member.login_enabled) {
      const email = normalizeEmail(member.email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) row.email = "Enter a valid email";
      else if (seen.has(email)) row.email = "That email is already in use";
      else seen.add(email);
    } else if (member.email.trim()) {
      row.email = "Remove the email for members without login";
    }
    if (Object.keys(row).length) errors[index] = row;
  });
  return errors;
}

function PairingResult({ credential }) {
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
    <div className="card" style={{ display: "grid", gap: "0.6rem", justifyItems: "start" }}>
      <h3 style={{ margin: 0 }}>Wall display ready</h3>
      {qr && <img src={qr} alt="Wall display pairing QR code" width={220} height={220} />}
      <div>
        <strong>Pairing URL</strong>
        <div className="small" style={{ overflowWrap: "anywhere" }}>{credential.pairingUrl}</div>
      </div>
      <div>
        <strong>Fallback code</strong>
        <div className="small">{credential.code}</div>
      </div>
    </div>
  );
}

function ResultScreen({ result, loginCount, onDone }) {
  const failures = result.email_failures || [];
  let delivery = "Welcome emails sent.";
  if (failures.length === loginCount && loginCount > 0) {
    delivery = "No welcome emails could be delivered.";
  } else if (failures.length) {
    delivery = "Some welcome emails could not be delivered.";
  }
  return (
    <div className="login-wrap">
      <ScreenBrand />
      <div className="card login-card">
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Your clan is ready</h2>
        <p className="small" style={{ margin: "0 0 1rem", color: "var(--muted)" }}>
          {result.members_created} family member{result.members_created === 1 ? "" : "s"} added. {delivery}
        </p>
        {failures.length > 0 && (
          <div className="status-banner status-banner--urgent" role="alert" style={{ marginBottom: "1rem" }}>
            Could not email: {failures.map((failure) => failure.email).join(", ")}. An Admin can resend invitations or reset passwords from the Members page.
          </div>
        )}
        {result.wall_display && <PairingResult credential={result.wall_display.credential} />}
        <button className="primary" type="button" style={{ marginTop: "1rem" }} onClick={onDone}>
          Go to Clanboard
        </button>
      </div>
    </div>
  );
}

function ScreenBrand() {
  return (
    <div className="login-brand">
      <Logo size={150} />
      <h1><span className="clan">Clan</span> <span className="board">Board</span></h1>
      <p className="login-tagline">Set up your family</p>
    </div>
  );
}

export default function OnboardingWizard({ user, onDone }) {
  const [step, setStep] = useState("members");
  const [members, setMembers] = useState([]);
  const [errors, setErrors] = useState({});
  const [error, setError] = useState("");
  const [label, setLabel] = useState("");
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [loginCount, setLoginCount] = useState(0);

  function update(index, field, value) {
    setMembers((current) =>
      current.map((member, i) => (i === index ? { ...member, [field]: value } : member))
    );
    setErrors((current) => {
      const next = { ...current };
      if (next[index]) {
        const row = { ...next[index] };
        delete row[field];
        if (Object.keys(row).length) next[index] = row;
        else delete next[index];
      }
      return next;
    });
  }

  function addMember() {
    setMembers((current) => [...current, blankMember()]);
  }

  function removeMember(index) {
    setMembers((current) => current.filter((_, i) => i !== index));
    setErrors({});
  }

  async function finish(wallDisplay) {
    const nextErrors = validateMembers(members, user.email);
    if (Object.keys(nextErrors).length) {
      setErrors(nextErrors);
      setError("Fix the highlighted member details.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      setLoginCount(members.filter((member) => member.login_enabled).length);
      const response = await completeOnboarding({
        members: members.map((member) => ({
          name: member.name.trim(),
          role: member.role,
          birthday: member.birthday || null,
          login_enabled: member.login_enabled,
          email: member.login_enabled ? member.email.trim() : null,
        })),
        wall_display: wallDisplay,
      });
      setResult(response);
    } catch (err) {
      if (Array.isArray(err.errors)) {
        const rowErrors = {};
        err.errors.forEach((item) => {
          if (typeof item.row !== "number" || typeof item.field !== "string") return;
          rowErrors[item.row] = { ...(rowErrors[item.row] || {}), [item.field]: item.message };
        });
        setErrors(rowErrors);
        setError("Fix the highlighted member details.");
      } else {
        setError(err.message);
      }
    } finally {
      setBusy(false);
    }
  }

  if (result) return <ResultScreen result={result} loginCount={loginCount} onDone={onDone} />;

  if (step === "wall") {
    return (
      <div className="login-wrap">
        <ScreenBrand />
        <div className="card login-card">
          <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Add a wall display?</h2>
          <p className="small" style={{ margin: "0 0 1.5rem", color: "var(--muted)" }}>
            Pair a household screen to show tasks and the calendar. You can add one later from Admin.
          </p>
          <div style={{ display: "grid", gap: "0.6rem" }}>
            <div className="field">
              <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Display name" autoFocus />
            </div>
            {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
            <button
              className="primary"
              type="button"
              disabled={busy || !label.trim()}
              onClick={() => finish({ label: label.trim() })}
            >
              {busy ? "Saving…" : "Create display and finish"}
            </button>
            <button className="small" type="button" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} onClick={() => finish(null)} disabled={busy}>
              Skip and finish
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="login-wrap">
      <ScreenBrand />
      <div className="card login-card" style={{ maxWidth: 620 }}>
        <h2 style={{ margin: "1.25rem 0 0.4rem" }}>Who's in your clan?</h2>
        <p className="small" style={{ margin: "0 0 1rem", color: "var(--muted)" }}>
          You're the owner. Add everyone else now; you can invite more people later.
        </p>
        <div className="card" style={{ display: "grid", gap: "0.25rem", marginBottom: "0.8rem" }}>
          <strong>{user.name} (you)</strong>
          <span className="small muted">Owner · {user.email} · password set</span>
        </div>
        {members.map((member, index) => (
          <div className="card" key={member.id} style={{ display: "grid", gap: "0.6rem", marginBottom: "0.8rem" }}>
            <div className="field">
              <input value={member.name} onChange={(e) => update(index, "name", e.target.value)} placeholder="Name" />
              <FieldError message={errors[index]?.name} />
            </div>
            <div className="field">
              <select value={member.role} onChange={(e) => update(index, "role", e.target.value)}>
                {ROLES.map((role) => <option key={role} value={role}>{role}</option>)}
              </select>
              <FieldError message={errors[index]?.role} />
            </div>
            <div className="field">
              <input type="date" value={member.birthday} onChange={(e) => update(index, "birthday", e.target.value)} placeholder="Birthday (optional)" />
              <FieldError message={errors[index]?.birthday} />
            </div>
            <label className="small">
              <input type="checkbox" checked={member.login_enabled} onChange={(e) => update(index, "login_enabled", e.target.checked)} /> Can sign in
            </label>
            {member.login_enabled && (
              <div className="field">
                <input type="email" value={member.email} onChange={(e) => update(index, "email", e.target.value)} placeholder="Email for temporary password" />
                <FieldError message={errors[index]?.email} />
              </div>
            )}
            <button type="button" className="small" style={{ background: "none", border: "none", color: "var(--red)", cursor: "pointer" }} onClick={() => removeMember(index)}>
              Remove
            </button>
          </div>
        ))}
        {error && <p className="small" style={{ color: "var(--red)", margin: 0 }}>{error}</p>}
        <button className="primary" type="button" onClick={addMember}>Add family member</button>
        <button className="primary" type="button" disabled={busy} onClick={() => setStep("wall")}>Continue</button>
        <button className="small" type="button" style={{ background: "none", border: "none", color: "var(--muted)", cursor: "pointer" }} disabled={busy} onClick={() => finish(null)}>
          Finish without a wall display
        </button>
      </div>
    </div>
  );
}
