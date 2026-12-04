import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const readme = readFileSync(join(root, "README.md"), "utf8");
const config = readFileSync(join(root, "server", "src", "core", "config.ts"), "utf8");
const spec = readFileSync(join(root, "docs", "spec.md"), "utf8");
// The consumer-social-sign-in change is archived; its requirements live in
// the main social-sign-in spec now.
const delta = readFileSync(join(root, "openspec", "specs", "social-sign-in", "spec.md"), "utf8");
const settingsPanel = readFileSync(
  join(root, "client", "src", "modules", "admin", "BasicSettingsPanel.jsx"),
  "utf8"
);

const names = [
  "SOCIAL_GOOGLE_CLIENT_ID",
  "SOCIAL_GOOGLE_CLIENT_SECRET",
  "SOCIAL_GOOGLE_CALLBACK_URL",
  "SOCIAL_GOOGLE_ISSUER",
  "SOCIAL_GOOGLE_AUTHORIZATION_URL",
  "SOCIAL_GOOGLE_TOKEN_URL",
  "SOCIAL_GOOGLE_JWKS_URL",
  "SOCIAL_MICROSOFT_CLIENT_ID",
  "SOCIAL_MICROSOFT_CLIENT_SECRET",
  "SOCIAL_MICROSOFT_CALLBACK_URL",
  "SOCIAL_MICROSOFT_AUTHORITY",
  "SOCIAL_MICROSOFT_ISSUER",
  "SOCIAL_MICROSOFT_AUTHORIZATION_URL",
  "SOCIAL_MICROSOFT_TOKEN_URL",
  "SOCIAL_MICROSOFT_JWKS_URL",
];

for (const name of names) {
  assert(readme.includes(name), `README documents ${name}`);
  const prefix = name.startsWith("SOCIAL_GOOGLE_") ? "SOCIAL_GOOGLE" : "SOCIAL_MICROSOFT";
  const suffix = name.slice(prefix.length);
  assert(config.includes(`"${prefix}"`), `config loader uses ${prefix}`);
  assert(config.includes(suffix), `config loader reads ${name}`);
}

assert(
  readme.includes("/api/auth/social/google/callback"),
  "README documents the Google callback URL"
);
assert(
  readme.includes("/api/auth/social/microsoft/callback"),
  "README documents the Microsoft callback URL"
);
assert(readme.includes("GOOGLE_API_KEY"), "README distinguishes the calendar API key");
assert(readme.includes("SITE_URL"), "README documents SITE_URL");
assert(config.includes('"SITE_URL"'), "config loader reads SITE_URL");
assert(settingsPanel.includes("site_url_source"), "admin UI reads the effective site URL source");
assert(settingsPanel.includes("SITE_URL"), "admin UI explains deployment-configured site URL");

const specText = spec.toLocaleLowerCase();
const deltaText = delta.toLocaleLowerCase();
for (const phrase of [
  "google and personal microsoft",
  "verified email",
  "auto-link",
  "pending social signup",
  "profile → security",
  "last sign-in method",
  "passwordless",
  "impersonated",
]) {
  assert(specText.includes(phrase), `docs/spec.md covers ${phrase}`);
  assert(deltaText.includes(phrase), `delta spec covers ${phrase}`);
}

console.log("social configuration docs verified");
