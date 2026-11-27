// Per-instance audit table for repeating tasks: one row per scheduled
// occurrence, materialized ahead of time (completed_at NULL = scheduled but
// not done yet). Keeps completed days, missed days, and days deliberately
// skipped ("skip today", skipped_at set) for later review.
//
// Lives outside modules/tasks/index.js so the test harness can apply the
// exact same migration without pulling in the ws/realtime module graph.
export async function ensureTaskOccurrencesTable(db) {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS task_occurrences (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      clan_id INTEGER NOT NULL DEFAULT 1 REFERENCES clans(id) ON DELETE CASCADE,
      task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      occurrence_date TEXT NOT NULL,
      completed_at TEXT,          -- NULL = scheduled / not completed
      completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      reviewed_at TEXT,
      skipped_at TEXT             -- non-NULL = the day was skipped on purpose
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_task_occurrences_clan_task_date
      ON task_occurrences(clan_id, task_id, occurrence_date);
  `);

  const occColsRes = await db.prepare(`PRAGMA table_info("task_occurrences")`).all();
  const occInfo = Array.isArray(occColsRes) ? occColsRes : occColsRes.results ?? [];
  const has = (name) => occInfo.some((c) => c.name === name);
  const completedCol = occInfo.find((c) => c.name === "completed_at");
  if (completedCol && Number(completedCol.notnull) === 1) {
    await db.exec(`
      CREATE TABLE task_occurrences_rebuild (
        id INTEGER PRIMARY KEY,
        clan_id INTEGER NOT NULL DEFAULT 1 REFERENCES clans(id) ON DELETE CASCADE,
        task_id INTEGER NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
        occurrence_date TEXT NOT NULL,
        completed_at TEXT,
        completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TEXT,
        skipped_at TEXT
      );
      INSERT INTO task_occurrences_rebuild
        (id, clan_id, task_id, occurrence_date, completed_at, completed_by, reviewed_at, skipped_at)
        SELECT id, COALESCE(clan_id, 1), task_id, occurrence_date, completed_at, completed_by, reviewed_at, skipped_at
        FROM task_occurrences;
      DROP TABLE task_occurrences;
      ALTER TABLE task_occurrences_rebuild RENAME TO task_occurrences;
      CREATE UNIQUE INDEX idx_task_occurrences_clan_task_date
        ON task_occurrences(clan_id, task_id, occurrence_date);
    `);
  } else {
    if (!has("clan_id")) {
      await db.exec("ALTER TABLE task_occurrences ADD COLUMN clan_id INTEGER NOT NULL DEFAULT 1 REFERENCES clans(id)");
    }
    if (!has("skipped_at")) {
      await db.exec("ALTER TABLE task_occurrences ADD COLUMN skipped_at TEXT");
    }
  }
}
