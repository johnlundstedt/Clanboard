import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const app = readFileSync(join(srcDir, "App.jsx"), "utf8");
const api = readFileSync(join(srcDir, "api.js"), "utf8");
const wizard = readFileSync(join(srcDir, "components", "OnboardingWizard.jsx"), "utf8");

assert(app.includes("user.must_change_password"), "forced password change still gates the app");
assert(app.includes("onDone={handlePasswordChanged}"), "password change reloads the session");
assert(app.includes('navigate(me?.onboarding_required ? "/onboarding" : "/")'));
assert(app.includes("user.onboarding_required || route.view === \"onboarding\""));
assert(app.includes("<OnboardingWizard user={user} onDone={handleOnboardingDone} />"));

const socialSignupStart = app.indexOf("<SocialSignupScreen");
const socialSignupRoute = app.slice(
  socialSignupStart,
  app.indexOf("/>", socialSignupStart)
);
assert(
  socialSignupRoute.includes("onDone={handleAuthDone}"),
  "social signup reuses the normal auth decision path"
);
const forcedPasswordIndex = app.indexOf("if (user.must_change_password)");
const onboardingIndex = app.indexOf('if (user.onboarding_required || route.view === "onboarding")');
assert(
  forcedPasswordIndex >= 0 && onboardingIndex > forcedPasswordIndex,
  "forced password change remains the only gate before onboarding"
);
assert(
  !socialSignupRoute.includes("SetPasswordScreen"),
  "social signup never routes to a forced-password screen"
);

assert(api.includes("err.errors = errorBody.errors"), "row errors reach the wizard");
assert(api.includes('req("/onboarding/complete"'));

assert(wizard.includes("Owner · {user.email} · password set"), "owner row is identity-locked");
assert(wizard.includes("Add family member"), "member rows can be added");
assert(wizard.includes("Remove"), "member rows can be removed");
assert(wizard.includes("{ROLES.map((role) =>"), "role select uses seeded roles");
assert(wizard.includes("Can sign in"), "login toggle is present");
assert(wizard.includes('type="date"'), "birthday is optional");
assert(wizard.includes("FieldError message={errors[index]"), "invalid rows show inline errors");
assert(wizard.includes("finish(null)"), "skip paths complete onboarding");
assert(wizard.includes("wall_display"), "wall display create path sends display details");
assert(wizard.includes('alt="Wall display pairing QR code"'), "QR code is shown inline");
assert(wizard.includes("Pairing URL"), "pairing URL is shown inline");
assert(wizard.includes("Fallback code"), "fallback code is shown inline");
assert(wizard.includes("No welcome emails could be delivered."));
assert(wizard.includes("Some welcome emails could not be delivered."));
assert(wizard.includes("Welcome emails sent."));
assert(wizard.includes("An Admin can resend invitations or reset passwords"));
const resultBlock = wizard.slice(
  wizard.indexOf("function ResultScreen"),
  wizard.indexOf("function ScreenBrand")
);
assert(!/temporary password/i.test(resultBlock), "result never exposes passwords");

console.log("client onboarding flow verified");
