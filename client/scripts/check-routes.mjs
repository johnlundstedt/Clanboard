import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { clanPath, readClanRoute } from "../src/router.js";

const clientDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const rootDir = resolve(clientDir, "..");

const cases = [
  ["/c/smiths/signup", { slug: "smiths", view: "signup" }],
  ["/c/smiths/login", { slug: "smiths", view: "login" }],
  ["/c/smiths/invite/abc123", { slug: "smiths", view: "invite", token: "abc123" }],
  ["/c/smiths/invite?token=abc123", { slug: "smiths", view: "invite", token: "abc123" }],
  ["/c/smiths/kiosk", { slug: "smiths", view: "kiosk", pair: false }],
  ["/c/smiths/kiosk/pair", { slug: "smiths", view: "kiosk", pair: true, token: null }],
  [
    "/c/smiths/kiosk/pair?token=abc123",
    { slug: "smiths", view: "kiosk", pair: true, token: "abc123" },
  ],
  ["/c/smiths/billing", { slug: "smiths", view: "billing", success: false }],
  ["/c/smiths/billing/success", { slug: "smiths", view: "billing", success: true }],
  ["/c/smiths/admin", { slug: "smiths", view: "admin", section: null }],
  ["/c/smiths/admin/members", { slug: "smiths", view: "admin", section: "members" }],
  ["/operator", { slug: null, view: "operator" }],
];

for (const [path, expected] of cases) {
  const queryIndex = path.indexOf("?");
  const pathname = queryIndex === -1 ? path : path.slice(0, queryIndex);
  const search = queryIndex === -1 ? "" : path.slice(queryIndex);
  assert.deepEqual(
    { ...readClanRoute(pathname, search), ...expected },
    readClanRoute(pathname, search),
    `route ${path}`
  );
}

assert.equal(clanPath("smiths", "admin", "members"), "/c/smiths/admin/members");
assert.equal(clanPath("smiths"), "/c/smiths/");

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

const serverEntry = readFileSync(join(rootDir, "server", "src", "index.ts"), "utf8");
assert(serverEntry.includes('app.get("/c/:slug/*"'));
const wrangler = readFileSync(join(rootDir, "server", "wrangler.toml"), "utf8");
assert(wrangler.includes('not_found_handling = "single-page-application"'));
assert(wrangler.includes('run_worker_first = ["/", "/c/*"]'));

console.log("client routes and PWA fallback verified");
