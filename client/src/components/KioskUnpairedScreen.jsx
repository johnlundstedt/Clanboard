import Logo from "./Logo.jsx";

export default function KioskUnpairedScreen({ slug, onPairAgain }) {
  return (
    <div className="login-wrap">
      <div className="login-brand">
        <Logo size={150} />
        <h1>Display unpaired</h1>
        <p className="login-tagline">{slug || "Clanboard"}</p>
      </div>
      <div className="card login-card">
        <div className="status-banner status-banner--urgent" role="alert">
          This wall display was revoked or is no longer paired. Ask a clan admin for a new
          pairing credential.
        </div>
        <button className="primary" type="button" onClick={onPairAgain}>Pair again</button>
      </div>
    </div>
  );
}
