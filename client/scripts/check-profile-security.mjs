import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";

const srcDir = resolve(dirname(fileURLToPath(import.meta.url)), "..", "src");
const profile = readFileSync(
  join(srcDir, "modules", "profile", "ProfilePage.jsx"),
  "utf8"
);
const api = readFileSync(join(srcDir, "api.js"), "utf8");
const app = readFileSync(join(srcDir, "App.jsx"), "utf8");
const router = readFileSync(join(srcDir, "router.js"), "utf8");
const routerTypes = readFileSync(join(srcDir, "router.d.ts"), "utf8");
const styles = readFileSync(join(srcDir, "styles.css"), "utf8");

assert(profile.includes("getSocialProviders,"), "security loads configured providers");
assert(profile.includes("getSocialSecurity,"), "security loads remaining sign-in methods");
assert(profile.includes("startSocialSignIn,"), "security imports link start helper");
assert(profile.includes("unlinkSocialProvider,"), "security imports unlink helper");
assert(profile.includes("Promise.all([getSocialProviders(), getSocialSecurity()])"));
assert(profile.includes("Remaining sign-in methods:"), "remaining methods are displayed");
assert(profile.includes("startSocialSignIn(provider, \"link\")"), "link starts authenticated flow");
assert(profile.includes("await unlinkSocialProvider(provider)"), "unlink posts to the server");
assert(profile.includes("setMethods({"), "unlink applies the returned methods");
assert(profile.includes("password: !!result.password"), "unlink updates password availability");
assert(profile.includes("providers: Array.isArray(result.providers)"), "unlink updates linked providers");
assert(profile.includes("const lastMethod = !methods.password && methods.providers.length <= 1;"));
assert(
  profile.includes("disabled={lastMethod || !!securityBusy || impersonating}"),
  "unlink is disabled for the last method"
);
assert(
  profile.includes("Add a password or link another sign-in method before unlinking"),
  "last-method messaging is shown"
);
assert(profile.includes("role=\"alert\""), "security errors are announced");
assert(profile.includes("role=\"status\""), "successful unlink is announced");

assert(
  api.includes("window.location.assign(`/api/auth/social/${provider}/start?intent=${intent}`)"),
  "link start navigates to the server route"
);
assert(api.includes("req(\"/auth/social/unlink\""), "unlink uses the server route");
assert(api.includes("JSON.stringify({ provider })"), "unlink sends the provider");

assert(router.includes("path === \"/profile\""), "router recognizes profile");
assert(routerTypes.includes("| \"profile\""), "route types include profile");
assert(
  app.includes("view === \"profile\" || route.view === \"profile\""),
  "app renders profile from menu and URL"
);
assert(app.includes("socialLinked={!!route.socialLinked}"), "link success notice is passed through");
assert(styles.includes(".security-provider"), "security rows are styled");

console.log("profile security verified");
