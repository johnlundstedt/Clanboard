import Database from "better-sqlite3";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { applyDemoReset } from "../core/demo-reset.js";
import { applyMigrationStatements, type MigratableDatabase } from "../core/migrations.js";
import { ensureTenantSchema, preflightEmailIdentity } from "../core/tenant-migration.js";
import { ensureListItemsColumns } from "../modules/lists/list-items-columns.js";
import { ensureHolidaysTable } from "../modules/dashboard/holidays-table.js";
import { ensureTaskOccurrencesTable } from "../modules/tasks/task-occurrences-table.js";
import { ensureTaskSchemaCleanup } from "../modules/tasks/task-schema-cleanup.js";

const DATA_DIR = process.env.DATA_DIR || join(process.cwd(), "data");
mkdirSync(DATA_DIR, { recursive: true });
const dbPath = join(DATA_DIR, "clanboard.db");

async function main(): Promise<never> {
  const db = new Database(dbPath);
  try {
    db.pragma("journal_mode = WAL");
    const migratable = db as unknown as MigratableDatabase;
    await preflightEmailIdentity(migratable);
    await applyMigrationStatements(migratable, "drizzle", { idempotent: true });
    await ensureTenantSchema(migratable);
    await ensureTaskOccurrencesTable(db);
    await ensureListItemsColumns(db);
    await ensureTaskSchemaCleanup(db);
    await ensureHolidaysTable(db);
    const applied = await applyDemoReset(db);
    console.log(`[db:demo-reset] applied ${applied} statements -> ${dbPath}`);
    process.exit(0);
  } catch (err) {
    console.error(`[db:demo-reset] failed: ${(err as Error).message}`);
    process.exit(1);
  } finally {
    db.close();
  }
}

main();
