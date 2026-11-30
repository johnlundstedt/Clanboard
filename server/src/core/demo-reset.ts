import { DEMO_RESET_SQL } from "../db/demo-reset-sql.js";
import { migrationStatementsFromText } from "./migrations.js";

export function demoResetStatements(): string[] {
  return migrationStatementsFromText(DEMO_RESET_SQL);
}

type ExecFn = (sql: string) => unknown;

async function applyTransactional(db: unknown, exec: ExecFn): Promise<void> {
  const run = (sql: string): unknown => (exec as (this: unknown, sql: string) => unknown).call(db, sql);
  await run("BEGIN IMMEDIATE");
  try {
    await run(DEMO_RESET_SQL);
    await run("COMMIT");
  } catch (error) {
    try {
      await run("ROLLBACK");
    } catch {
      throw error;
    }
    throw error;
  }
}

export async function applyDemoReset(db: unknown): Promise<number> {
  const statements = demoResetStatements();
  const database = db as {
    prepare(sql: string): unknown;
    batch?: unknown;
    exec?: unknown;
  };
  const prepared = statements.map((sql) => database.prepare(sql));

  if (typeof database.batch === "function") {
    await (database.batch as (statements: unknown[]) => Promise<unknown>).call(database, prepared);
    return statements.length;
  }

  if (typeof database.exec === "function") {
    await applyTransactional(database, database.exec as ExecFn);
    return statements.length;
  }

  for (const statement of prepared) {
    await (statement as { run(): unknown }).run();
  }
  return statements.length;
}
