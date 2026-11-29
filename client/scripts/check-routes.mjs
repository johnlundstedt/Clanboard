import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { readClanRoute } from "../src/router.js";

const clientDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const srcDir = join(clientDir, "src");

const cases = [
  ["/", "", { view: "home", token: null }],
  ["/login", "", { view: "login", token: null }],
  ["/signup", "", { view: "signup", token: null }],
  ["/social-signup", "", { view: "social-signup", token: null }],
  ["/onboarding", "", { view: "onboarding", token: null }],
  ["/invite", "?token=abc123", { view: "invite", token: "abc123" }],
  ["/kiosk", "", { view: "kiosk", pair: false, token: null }],
  ["/kiosk/pair", "", { view: "kiosk", pair: true, token: null }],
  ["/kiosk/pair", "?token=abc123", { view: "kiosk", pair: true, token: "abc123" }],
  ["/billing", "", { view: "billing", success: false, token: null }],
  ["/billing/success", "", { view: "billing", success: true, token: null }],
  ["/profile", "", { view: "profile", token: null, security: false, socialLinked: false }],
  [
    "/profile",
    "?security=1&social_linked=1",
    { view: "profile", token: null, security: true, socialLinked: true },
  ],
  ["/admin", "", { view: "admin", section: null, token: null }],
  ["/admin/members", "", { view: "admin", section: "members", token: null }],
  ["/operator", "", { view: "operator", token: null }],
];

for (const [pathname, search, expected] of cases) {
  assert.deepEqual(readClanRoute(pathname, search), expected, `route ${pathname}${search}`);
}

for (const pathname of ["/c/smiths/login", "/c/smiths", "/unknown", "/billing/unknown"]) {
  assert.equal(readClanRoute(pathname).view, "notfound", `legacy route ${pathname}`);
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
assert(serviceWorker.includes("/index.html"));
assert(serviceWorker.includes("/^\\/api\\//"));
assert(serviceWorker.includes("/^\\/uploads\\//"));

const viteConfig = readFileSync(join(clientDir, "vite.config.js"), "utf8");
assert(viteConfig.includes('navigateFallback: "/index.html"'));
assert(viteConfig.includes("/^\\/api\\//"));
assert(viteConfig.includes("/^\\/uploads\\//"));

const wrangler = readFileSync(join(clientDir, "..", "server", "wrangler.toml"), "utf8");
assert(wrangler.includes('not_found_handling = "single-page-application"'));

console.log("client routes and PWA fallback verified");
