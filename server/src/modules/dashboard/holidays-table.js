// Holidays defined by an admin and displayed with a countdown on the
// dashboard. Kept as a standalone helper (like the tasks module's table
// helpers) so the container boot and the test harness can provision it without
// pulling in the dashboard module's route/realtime graph.
export async function ensureHolidaysTable(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clan_id INTEGER NOT NULL DEFAULT 1 REFERENCES clans(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      date TEXT NOT NULL,          -- YYYY-MM-DD (year is the anchor for recurring holidays)
      recurring INTEGER NOT NULL DEFAULT 1,
      icon TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_holidays_clan ON holidays(clan_id);
  `);
  // Older container databases predate the icon column.
  const result = await db.prepare("PRAGMA table_info(holidays)").all();
  const columns = Array.isArray(result) ? result : (result.results ?? []);
  if (!columns.some((column) => column.name === "icon")) {
    await db.exec("ALTER TABLE holidays ADD COLUMN icon TEXT;");
  }
}
