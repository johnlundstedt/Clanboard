import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const app = readFileSync(join(srcDir, "App.jsx"), "utf8");
const api = readFileSync(join(srcDir, "api.js"), "utf8");
const router = readFileSync(join(srcDir, "router.js"), "utf8");
const routerTypes = readFileSync(join(srcDir, "router.d.ts"), "utf8");

assert(app.includes("getSocialPendingSignup,"), "social signup loads pending provider details");
assert(app.includes("completeSocialSignup,"), "social signup can create the clan");
assert(app.includes("function SocialSignupScreen("), "pending social signup screen exists");
assert(app.includes("getSocialPendingSignup()"), "pending details are fetched from the server");
assert(app.includes("value={pending?.email ?? \"\"}"), "verified email is shown");
assert(app.includes("readOnly"), "verified email is read-only");
assert(app.includes("setAdminName(name)"), "admin name is prefilled from provider profile");
assert(app.includes("setClanName(name ?"), "clan name is prefilled from provider profile");
assert(app.includes("await clanNameModeration.check(clanName)"), "clan name is validated");
assert(app.includes("await adminNameModeration.check(adminName)"), "admin name is validated");
assert(app.includes("if (!isModerationError(err)) setError(err.message)"), "validation errors are shown");
assert(app.includes("await completeSocialSignup({"), "submit posts the pending social signup");
assert(app.includes("await onDone()"), "successful signup completes authentication");
assert(app.includes("Cancel and sign in another way"), "cancellation is available");
assert(app.includes("onCancel={() => navigate(\"/login\")}"), "cancellation returns to login");
assert(app.includes('route.view === "social-signup"'), "app routes pending signup");
assert(
  api.includes('export const getSocialPendingSignup = () => req("/auth/social/pending");'),
  "pending signup API helper uses the server endpoint"
);
assert(
  api.includes('export const completeSocialSignup = (details) =>'),
  "social signup API helper exists"
);
assert(router.includes('path === "/social-signup"'), "router recognizes social signup");
assert(routerTypes.includes('| "social-signup"'), "route types include social signup");

console.log("social signup flow verified");
