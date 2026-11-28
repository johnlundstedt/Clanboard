import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import bcrypt from "bcryptjs";
import { drizzle as drizzleFromSqlite } from "drizzle-orm/better-sqlite3";
import { db } from "./db.js";
import { initContainerDb } from "./core/container-db.js";
import { memberEnabledModules, publicUser } from "./core/auth.js";
import { initEmailConfig } from "./core/email.js";
import { initCalendarConfig } from "./core/calendar.js";
import { configureModeration, moderationEnabledFromEnv } from "./core/moderation.js";
import { createFsStorage } from "./core/storage-fs.js";
import { isPhotoKeyForClan } from "./core/storage.js";
import { createSecurity, getScope } from "./web/helpers.js";
import { hasValidSession, resolveEntryClan } from "./web/landing.js";
import { initSecurity, security as getSecurity } from "./web/security.js";
import { initStorage, storage } from "./web/storage.js";
import { registerModule, initModules, mountModules, startModuleJobs, listModulesStatus } from "./modules/registry.js";
import { setupRealtime, broadcast as rawWsBroadcast } from "./realtime.js";
import { bindWsBroadcast } from "./web/events.js";
import { changeLog } from "./core/changes.js";
import { initConfig } from "./core/config.js";
import { ensureTenantSchema } from "./core/tenant-migration.js";
import { ensureOperatorBootstrap } from "./core/operators.js";

import authModule from "./modules/auth/index.js";
import operatorModule from "./modules/operator/index.js";
import listsModule from "./modules/lists/index.js";
import tasksModule from "./modules/tasks/index.js";
import mealPlanModule from "./modules/mealplan/index.js";
import calendarModule from "./modules/calendar/index.js";
import dashboardModule from "./modules/dashboard/index.js";
import adminModule from "./modules/admin/index.js";
import moderationModule from "./modules/moderation/index.js";
import moderationPublicModule from "./modules/moderation-public/index.js";
import moderationPolicyModule from "./modules/moderation-policy/index.js";

initConfig(process.env);
configureModeration({ enabled: moderationEnabledFromEnv(process.env.MODERATION_ENABLED) });

const cwd = process.cwd();
const __dirname = path.dirname(fileURLToPath(import.meta.url));

await ensureTenantSchema(db);

// --- First-run bootstrap: create an admin account if there are no users ------
const userCount = (db.prepare("SELECT COUNT(*) AS c FROM users").get() as { c: number }).c;
if (userCount === 0) {
  const name = process.env.ADMIN_NAME || "Admin";
  const password = process.env.ADMIN_PASSWORD || "admin1234";
  const hash = bcrypt.hashSync(password, 10);
  db.prepare(`
    INSERT INTO users (name, is_admin, password_hash)
    VALUES (?, 1, ?)
  `).run(name, hash);
  console.log("[bootstrap] Created initial admin account:");
  console.log(`  name:     ${name}`);
  console.log(`  password: ${password}`);
  if (!process.env.ADMIN_PASSWORD) {
    console.log("  (set ADMIN_NAME / ADMIN_PASSWORD env vars to choose your own)");
  }
}

registerModule(listsModule);
registerModule(tasksModule);
registerModule(mealPlanModule);
registerModule(calendarModule);
registerModule(dashboardModule);
registerModule(adminModule);
registerModule(moderationModule);
registerModule(moderationPublicModule);
registerModule(moderationPolicyModule);

// Portable core seam: build the Drizzle DbClient over the raw better-sqlite3
// handle and bind it before any security/module handler can read it. `db`
// (raw) stays available to the bootstrap + members queries below; module
// migrate() receives the raw driver for its CREATE TABLE / seed work.
const drizzleDb = drizzleFromSqlite(db);
initContainerDb(drizzleDb);

await initModules(drizzleDb, db);
await ensureOperatorBootstrap(drizzleDb);

const secret = process.env.SESSION_SECRET || "clanboard-dev-secret-change-me";
const security = createSecurity(drizzleDb, secret, process.env.NODE_ENV === "production");
initSecurity(security);

initEmailConfig({ resendApiKey: process.env.RESEND_API_KEY ?? null });
initCalendarConfig({ googleApiKey: process.env.GOOGLE_API_KEY ?? null });

const app = new Hono();

// Public endpoints (login + module list for the app shell)
app.route("/api/auth", authModule.app);
app.route("/api/operator", operatorModule.app);
app.get("/api/modules", async (c) =>
  c.json(await listModulesStatus((await security.scope(c))?.clanId ?? 1))
);

// Household member list (for the wall display and member pickers), each with
// their resolved module access. Any authenticated user can view it.
app.get("/api/members", security.authenticated, async (c) => {
  const clanId = getScope(c).clanId;
  const rows = db
    .prepare("SELECT * FROM users WHERE clan_id = ? ORDER BY id")
    .all(clanId) as Array<Record<string, unknown>>;
  const out = await Promise.all(
    rows.map(async (u) => ({
      ...publicUser(u as unknown as import("./core/auth.js").AuthUserRow),
      enabled_modules: await memberEnabledModules(
        drizzleDb,
        u as unknown as import("./core/auth.js").AuthUserRow,
        clanId
      ),
    }))
  );
  return c.json(out);
});

// Changes poll: "what changed after revision N on epoch E?" Returns distinct
// tables touched since then (or "*" for a full refresh when the client's
// revision/epoch can't be reconciled). Authenticated so it only answers logged-
// in clients; portable — same handler shape on the Workers entry.
app.get("/api/changes", security.authenticated, (c) => {
  const sinceRaw = c.req.query("since");
  const epochRaw = c.req.query("epoch");
  const req = {
    since: sinceRaw === undefined ? undefined : Number(sinceRaw),
    sinceEpoch: epochRaw === undefined ? undefined : Number(epochRaw),
  };
  return c.json(changeLog.snapshot(req, getScope(c).clanId));
});

mountModules(app, {
  authenticated: security.authenticated,
  guards: { admin: security.requireAdmin, "moderation-policy": security.requireAdmin },
});

// Serve uploaded member photos through the storage adapter (fs here, R2 on
// the Workers entry). Keys are server-generated, but serve paths are treated
// as untrusted anyway.
const dataDir = process.env.DATA_DIR || path.join(cwd, "data");
initStorage(createFsStorage(path.join(dataDir, "uploads")));
app.get("/uploads/*", security.authenticated, async (c) => {
  let key: string;
  try {
    key = decodeURIComponent(c.req.path.slice("/uploads/".length));
  } catch {
    return new Response("Not found", { status: 404 });
  }
  if (!isPhotoKeyForClan(key, getScope(c).clanId)) {
    return new Response("Not found", { status: 404 });
  }
  const file = await storage().get(key);
  if (!file) return new Response("Not found", { status: 404 });
  return new Response(file.bytes, {
    status: 200,
    headers: { "Content-Type": file.contentType },
  });
});

// Serve the built client in production
const publicDir = path.join(__dirname, "..", "public");

// SPA fallback: any unmapped path returns the app shell.
let indexContent = "";
try {
  indexContent = fs.readFileSync(path.join(publicDir, "index.html"), "utf8");
} catch (err) {
  console.error("[static] missing client index.html:", err);
}

// Marketing homepage: signed-out visitors to "/" get home.html; signed-in
// users fall through to the app shell (same rule as the Worker).
let homeContent = "";
try {
  homeContent = fs.readFileSync(path.join(publicDir, "home.html"), "utf8");
} catch {
  // No home.html in the build: "/" just serves the app as before.
}
app.get("/", async (c, next) => {
  if (!homeContent || (await hasValidSession(c.req.header("Cookie"), secret))) return next();
  return c.html(homeContent, 200);
});

// Clan entry URLs resolve before static/SPA fallback. A signed-in user cannot
// switch clans by changing the URL; an unknown slug gets a generic 404.
const clanEntry = async (c: import("hono").Context) => {
  const result = await resolveEntryClan(drizzleDb, c.req.path, c.req.header("Cookie"), secret);
  if (result.status !== 200) return c.text("Not found", result.status);
  return c.html(indexContent || "Clanboard API is running", 200);
};
app.get("/c/:slug", clanEntry);
app.get("/c/:slug/*", clanEntry);

app.use("/*", serveStatic({ root: publicDir }));

// SPA fallback: any unmapped path returns the app shell.
app.get("*", (c) => c.html(indexContent || "Clanboard API is running", 200));

const PORT = Number(process.env.PORT || 3001);
const server = serve({ fetch: app.fetch, port: PORT });
setupRealtime(server, async (cookieHeader: string | null) =>
  (await getSecurity().scopeFromCookieHeader(cookieHeader))?.clanId ?? null
);
bindWsBroadcast(rawWsBroadcast);
startModuleJobs();

console.log(`Clanboard server listening on port ${PORT}`);
if (process.env.NODE_ENV !== "production") {
  console.log("API base: http://localhost:" + PORT + "/api");
}