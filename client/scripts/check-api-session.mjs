import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { getApiSession, setApiSession } from "../src/api.js";
import { sessionClanId, sessionFromMe } from "../src/session.js";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const source = readFileSync(join(srcDir, "api.js"), "utf8");
const sessionSource = readFileSync(join(srcDir, "session.js"), "utf8");
const appSource = readFileSync(join(srcDir, "App.jsx"), "utf8");
const kioskSource = readFileSync(join(srcDir, "KioskShell.jsx"), "utf8");

assert.equal((source.match(/\bfetch\(/g) || []).length, 1, "all requests go through req()");
assert(!/X-Clan|clan-id/i.test(source), "no client-supplied clan header");
assert(source.includes('path.startsWith("/operator/")'), "non-operator paths reject tenant ids");
assert(!/\bslug\b/i.test(source), "auth and tenant APIs must not send tenant slugs");
assert(
  !/signup\/resend|signup\/verify|verifyEmail|resendVerification/.test(source),
  "verification APIs are removed"
);

assert(source.includes('export const getSocialProviders = () => req("/auth/social/providers");'));
assert(source.includes('export const getSocialSecurity = () => req("/auth/social/security");'));
assert(source.includes('export const getSocialPendingSignup = () => req("/auth/social/pending");'));
assert(source.includes('export const startSocialSignIn = (provider, intent = "login") =>'));
assert(source.includes("window.location.assign(`/api/auth/social/${provider}/start?intent=${intent}`)"));
assert(source.includes('export const completeSocialSignup = (details) =>'));
assert(source.includes('req("/auth/social/signup"'));
assert(source.includes('export const unlinkSocialProvider = (provider) =>'));
assert(source.includes('req("/auth/social/unlink"'));
assert(source.includes("export const login = (email, password) =>"));
assert(source.includes("JSON.stringify({ email, password })"));
assert(source.includes("export const forgotPassword = (email) =>"));
assert(source.includes("JSON.stringify({ email })"));
assert(source.includes("export const pairKiosk = (token) =>"));
assert(source.includes("JSON.stringify({ token })"));
assert(source.includes('export const getAdminSettings = () => req("/admin/settings");'));
assert(source.includes("export const setAdminSettings = (s) =>"));
assert(source.includes("export const completeOnboarding = (details) =>"));
assert(source.includes('req("/onboarding/complete"'));
assert(source.includes("err.errors = errorBody.errors"));

const blocks = source.split(/\nexport const /).slice(1);
for (const block of blocks) {
  const name = block.match(/^(\w+)/)?.[1] || "unknown";
  if (block.includes('"/operator/') || block.includes("`/operator/")) continue;
  assert(
    !/\bclanId\b|clan_id/.test(block),
    `${name} must not accept a client-supplied clan id`
  );
}

assert(!/\bslug\b|clan_slug|clanSlug|shouldRejectClanRoute/.test(sessionSource));
assert(!/clan_slug|clanSlug|shouldRejectClanRoute|route\.slug/.test(appSource));
assert(appSource.includes("Check your email"), "signup shows a check-email result");
assert(
  appSource.includes("We sent a temporary password to"),
  "check-email explains the mailed temporary password"
);
assert(!/verificationDone|verifyEmail|resendVerification|signup\/verify|signup\/resend/.test(appSource));
assert(!appSource.includes("Sign in to continue."));
assert(!appSource.includes("Clan {user.clan_id}"), "header must not expose the clan id");
assert(!kioskSource.includes("user.clan_id"), "kiosk header must not expose the clan id");
assert(appSource.includes("<strong>{user.name}</strong>"), "header shows the signed-in user's name");
assert(appSource.includes('<span className="small muted">{user.clan_name}</span>'));
assert(appSource.includes("onboarding_required"), "session flow carries the onboarding signal");
assert(appSource.includes("<OnboardingWizard"), "session flow renders the onboarding wizard");

assert.deepEqual(
  sessionFromMe({ id: 7, clan_id: 3, impersonation: { active: true } }),
  { userId: 7, clanId: 3, impersonating: true }
);
assert.deepEqual(sessionFromMe({ id: 8, clan_id: 4 }), {
  userId: 8,
  clanId: 4,
  impersonating: false,
});
assert.equal(sessionFromMe(null), null);

setApiSession({ id: 7, clan_id: 3, impersonation: { active: true } });
assert.deepEqual(getApiSession(), {
  userId: 7,
  clanId: 3,
  impersonating: true,
});
assert.equal(sessionClanId(getApiSession()), 3);
setApiSession(null);
assert.equal(getApiSession(), null);
assert.equal(sessionClanId(getApiSession()), null);

console.log("api session scoping verified");
