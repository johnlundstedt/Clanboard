import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { APP_BASE, appPath, isPublicRoute, readClanRoute } from "../src/router.js";

const clientDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(clientDir, "src");

const cases = [
  ["/app", "", { view: "home", token: null }],
  ["/app/", "", { view: "home", token: null }],
  ["/app/login", "", { view: "login", token: null }],
  ["/app/signup", "", { view: "signup", token: null }],
  ["/app/social-signup", "", { view: "social-signup", token: null }],
  ["/app/onboarding", "", { view: "onboarding", token: null }],
  ["/app/invite", "?token=abc123", { view: "invite", token: "abc123" }],
  ["/app/kiosk", "", { view: "kiosk", pair: false, token: null }],
  ["/app/kiosk/pair", "", { view: "kiosk", pair: true, token: null }],
  ["/app/kiosk/pair", "?token=abc123", { view: "kiosk", pair: true, token: "abc123" }],
  ["/app/billing", "", { view: "billing", success: false, token: null }],
  ["/app/billing/success", "", { view: "billing", success: true, token: null }],
  ["/app/profile", "", { view: "profile", token: null, security: false, socialLinked: false }],
  [
    "/app/profile",
    "?security=1&social_linked=1",
    { view: "profile", token: null, security: true, socialLinked: true },
  ],
  ["/app/admin", "", { view: "admin", section: null, token: null }],
  ["/app/admin/members", "", { view: "admin", section: "members", token: null }],
  ["/app/operator", "", { view: "operator", token: null }],
];

for (const [pathname, search, expected] of cases) {
  assert.deepEqual(readClanRoute(pathname, search), expected, `route ${pathname}${search}`);
}

// Outside /app nothing is an application view: legacy top-level paths are
// redirected by the server, and marketing pages never load the app.
for (const pathname of [
  "/",
  "/login",
  "/signup",
  "/admin",
  "/admin/members",
  "/kiosk/pair",
  "/privacy",
  "/apple",
  "/c/smiths/login",
  "/c/smiths",
  "/app/unknown",
  "/app/billing/unknown",
]) {
  assert.equal(readClanRoute(pathname).view, "notfound", `non-app route ${pathname}`);
}

assert.equal(APP_BASE, "/app");
assert.equal(appPath("/"), "/app");
assert.equal(appPath(""), "/app");
assert.equal(appPath("/admin/members"), "/app/admin/members");
assert.equal(appPath("/kiosk/pair?token=x"), "/app/kiosk/pair?token=x");

for (const path of ["/app/login", "/app/signup", "/app/social-signup", "/app/operator", "/app/kiosk/pair"]) {
  assert.equal(isPublicRoute(readClanRoute(path)), true, `public ${path}`);
}
assert.equal(isPublicRoute(readClanRoute("/app/invite", "?token=x")), true, "public /app/invite");
for (const path of ["/app", "/app/admin", "/app/profile", "/app/billing", "/app/onboarding", "/app/kiosk"]) {
  assert.equal(isPublicRoute(readClanRoute(path)), false, `private ${path}`);
}

const routerSource = readFileSync(join(srcDir, "router.js"), "utf8");
const routerTypes = readFileSync(join(srcDir, "router.d.ts"), "utf8");
const appSource = readFileSync(join(srcDir, "App.jsx"), "utf8");
assert(!/\/c\//.test(routerSource));
assert(!/\/c\//.test(routerTypes));
assert(!/\/c\//.test(appSource));
assert(!/clanPath/.test(routerSource));
assert(!/clanPath/.test(routerTypes));
assert(!/clan_slug|clanSlug|route\.slug/.test(appSource));

const indexHtml = readFileSync(join(clientDir, "dist", "index.html"), "utf8");
assert(indexHtml.includes('id="root"'));
assert(indexHtml.includes("/assets/"));

const serviceWorker = readFileSync(join(clientDir, "dist", "sw.js"), "utf8");
assert(serviceWorker.includes('createHandlerBoundToURL("/app")'), "SW falls back to the /app shell");
assert(serviceWorker.includes('{url:"app",'), "app shell is precached as /app");
assert(!serviceWorker.includes('"index.html"'), "index.html is not precached: Cloudflare redirects it to the homepage");
assert(serviceWorker.includes("/^\\/api\\//"));
assert(serviceWorker.includes("/^\\/uploads\\//"));
assert(serviceWorker.includes("allowlist:[/^\\/app(\\/|$)/]"), "SW only falls back for /app navigations");
assert(!/"(home|privacy|terms)\.html"/.test(serviceWorker), "marketing pages are not precached");

const manifest = JSON.parse(readFileSync(join(clientDir, "dist", "manifest.webmanifest"), "utf8"));
assert.equal(manifest.scope, "/app");
assert.equal(manifest.start_url, "/app");
const registerSW = readFileSync(join(clientDir, "dist", "registerSW.js"), "utf8");
assert(registerSW.includes("scope: '/app'"), "service worker registers with /app scope");

const viteConfig = readFileSync(join(clientDir, "vite.config.js"), "utf8");
assert(viteConfig.includes('navigateFallback: "/app"'));
assert(viteConfig.includes("/^\\/api\\//"));
assert(viteConfig.includes("/^\\/uploads\\//"));

const wrangler = readFileSync(join(clientDir, "..", "server", "wrangler.toml"), "utf8");
assert(wrangler.includes('not_found_handling = "single-page-application"'));

console.log("client routes and PWA fallback verified");
