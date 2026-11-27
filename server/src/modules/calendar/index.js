import { Hono } from "hono";
import { notifyCalendar } from "../../web/events.js";
import { getContainerDb } from "../../core/container-db.js";
import { getDb, getScope, numParam, readJson, respond } from "../../web/helpers.js";
import * as core from "../../core/calendar.js";

async function migrate(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS calendar_connections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider TEXT NOT NULL DEFAULT 'google',
      label TEXT,
      calendar_id TEXT NOT NULL,      -- Google Calendar ID, e.g. primary or an email-address id
      api_key TEXT,                   -- optional Google API key for read-only access
      color TEXT,                     -- display color for this calendar
      enabled INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      last_synced_at TEXT,            -- ISO 8601 of the last successful sync
      last_sync_error TEXT            -- error text of the last failed sync, cleared on success
    );

    CREATE TABLE IF NOT EXISTS calendar_cache (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      connection_id INTEGER NOT NULL REFERENCES calendar_connections(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL,
      summary TEXT,
      location TEXT,
      description TEXT,
      start_at TEXT,                  -- ISO 8601 (RFC3339)
      end_at TEXT,
      all_day INTEGER NOT NULL DEFAULT 0,
      color TEXT,
      UNIQUE(connection_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_calendar_cache_start ON calendar_cache(start_at);
  `);

  // Column-repair for databases created before these columns existed (older
  // D1/sqlite files). PRAGMA table_info works on every backend; the .all()
  // result is normalized across better-sqlite3 (array) and D1 (.results).
  const colsRes = await db.prepare(`PRAGMA table_info("calendar_connections")`).all();
  const cols = (Array.isArray(colsRes) ? colsRes : colsRes.results ?? []).map((c) => c.name);
  if (!cols.includes("last_synced_at")) {
    await db.exec("ALTER TABLE calendar_connections ADD COLUMN last_synced_at TEXT");
  }
  if (!cols.includes("last_sync_error")) {
    await db.exec("ALTER TABLE calendar_connections ADD COLUMN last_sync_error TEXT");
  }
}

const app = new Hono();

// --- Connections (admin-managed) ---------------------------------------------
app.get("/connections", (c) => respond(c, () => core.listConnections(getDb(c), getScope(c).clanId)));

app.post("/connections", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    const conn = await core.createConnection(getDb(c), body, getScope(c).clanId);
    // Fire-and-forget first sync; the result surfaces in GET /sync runs.
    core.syncConnection(getDb(c), conn).catch(() => {});
    return conn;
  }, { status: 201 })
);

app.patch("/connections/:id", (c) =>
  respond(c, async () => {
    const body = await readJson(c);
    return core.updateConnection(getDb(c), numParam(c, "id"), body, getScope(c).clanId);
  })
);

app.delete("/connections/:id", (c) =>
  respond(c, async () => {
    await core.deleteConnection(getDb(c), numParam(c, "id"), getScope(c).clanId);
    notifyCalendar(getScope(c).clanId);
    return null;
  }, { status: 204 })
);

// --- Events (read-only cache) ------------------------------------------------
// The timezone is threaded through so the server can stamp each event's local
// date/time; the client never converts.
app.get("/", (c) =>
  respond(c, () =>
    core.getEvents(
      getDb(c),
      c.req.query("start") || new Date().toISOString(),
      c.req.query("end"),
      c.get("timezone"),
      getScope(c).clanId
    )
  )
);

app.post("/sync", (c) =>
  respond(c, async () => {
    const result = await core.runSyncAll(getDb(c), getScope(c).clanId);
    notifyCalendar(getScope(c).clanId);
    return { ok: true, counts: result.counts, errors: result.errors };
  })
);

const jobs = [
  {
    name: "google-calendar-sync",
    intervalMs: 15 * 60 * 1000,
    run: async (clanId) => {
      const result = await core.runSyncAll(getContainerDb(), clanId);
      notifyCalendar(clanId);
      return result;
    },
  },
];

export default {
  name: "calendar",
  navLabel: "Calendar",
  migrate,
  app,
  jobs,
};