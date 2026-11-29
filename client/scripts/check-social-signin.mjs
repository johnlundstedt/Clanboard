import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const app = readFileSync(join(srcDir, "App.jsx"), "utf8");
const api = readFileSync(join(srcDir, "api.js"), "utf8");
const styles = readFileSync(join(srcDir, "styles.css"), "utf8");

assert(app.includes("getSocialProviders,"), "auth screens load configured providers");
assert(app.includes("startSocialSignIn,"), "auth screens import the social start helper");
assert(
  app.includes('const SOCIAL_PROVIDER_LABELS = { google: "Google", microsoft: "Microsoft" };'),
  "Google and Microsoft labels are available"
);
assert(app.includes("function SocialSignInButtons("), "shared social button component exists");
assert(app.includes("getSocialProviders()"), "social buttons load provider configuration");
assert(
  app.includes("onClick={() => start(provider.id)}"),
  "provider buttons submit a social start request"
);
assert(
  app.includes("startSocialSignIn(provider)"),
  "social start helper receives the selected provider"
);
assert(app.includes("Continue with {SOCIAL_PROVIDER_LABELS"), "social buttons render labels");
assert(app.includes('role="alert"'), "social errors are announced");
assert(app.includes("Social sign-in is unavailable right now."));
assert(app.includes("We couldn't start social sign-in. Please try again."));

const signupScreen = app.slice(
  app.indexOf("function SignupScreen"),
  app.indexOf("function InviteScreen")
);
const loginScreen = app.slice(app.indexOf("function LoginScreen"));
assert(signupScreen.includes("<SocialSignInButtons"), "signup renders social buttons");
assert(loginScreen.includes("<SocialSignInButtons"), "login renders social buttons");

assert(
  api.includes("window.location.assign(`/api/auth/social/${provider}/start?intent=${intent}`)"),
  "social start navigates to the server route"
);
assert(styles.includes(".social-buttons"), "social button styles exist");
assert(styles.includes(".social-button"), "social button base style exists");

console.log("social sign-in buttons verified");
