import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { applyMigrationStatements } from "../../src/core/migrations.js";
import { ensureTenantSchema, preflightEmailIdentity } from "../../src/core/tenant-migration.js";
import { ensureTaskOccurrencesTable } from "../../src/modules/tasks/task-occurrences-table.js";
import { ensureTaskSchemaCleanup } from "../../src/modules/tasks/task-schema-cleanup.js";
import { ensureListItemsColumns } from "../../src/modules/lists/list-items-columns.js";
import { ensureHolidaysTable } from "../../src/modules/dashboard/holidays-table.js";
import Database from "better-sqlite3";
import type { D1Database, R2Bucket } from "@cloudflare/workers-types";
import { drizzle as drizzleFromSqlite, type BetterSQLite3Database } from "drizzle-orm/better-sqlite3";
import { drizzle as drizzleFromD1, type DrizzleD1Database } from "drizzle-orm/d1";
import { Miniflare } from "miniflare";

// Dual-backend test harness: the SAME generated migration SQL and the SAME
// Drizzle query code run against better-sqlite3 (:memory:) and Miniflare D1.
// Any behavioural divergence between container (SQLite) and Cloudflare (D1)
// surfaces here instead of production.

// better-sqlite3 prepares are sync, D1 prepares are async; both are exposed
// through the loose structural shapes below so tests can treat them uniformly.
export interface MigratableDatabase {
  exec(sql: string): unknown;
  prepare(sql: string): unknown;
  close?(): Promise<void> | void;
}

// better-sqlite3 prepares are sync, D1 prepares are async; both are exposed
// through the loose structural shapes below so tests can treat them uniformly.

export interface TestDatabase {
  name: "sqlite" | "d1";
  db: BetterSQLite3Database & DrizzleD1Database;
  raw: MigratableDatabase;
  /** Run a raw SELECT and return plain rows (shape-normalized across backends). */
  queryAll(sql: string): Promise<Record<string, unknown>[]>;
  /** Truncate every table so each test starts clean. */
  reset(): Promise<void>;
  close(): Promise<void>;
}

export const ALL_TABLES = [
  "users",
  "external_identities",
  "member_roles",
  "role_modules",
  "modules",
  "settings",
  "user_modules",
  "sessions",
  "task_categories",
  "tasks",
  "task_assignees",
  "task_occurrences",
  "holidays",
  "lists",
  "list_items",
  "meal_plan",
  "calendar_connections",
  "calendar_cache",
  "billing_identities",
  "billing_events",
  "invitations",
  "instance_operators",
  "audit_entries",
  "moderation_terms",
  "kiosk_devices",
  "pricing_config",
  "clans",
];

// ---------------------------------------------------------------------------
// SQLite (container)
// ---------------------------------------------------------------------------

export async function makeSqliteDatabase(
  file = ":memory:",
  migrate = true
): Promise<TestDatabase> {
  const raw = new Database(file);
  if (migrate) {
    await preflightEmailIdentity(raw as unknown as import("../../src/core/migrations.js").MigratableDatabase);
    await applyMigrationStatements(
      raw as unknown as import("../../src/core/migrations.js").MigratableDatabase,
      "drizzle",
      { idempotent: true }
    );
    await ensureTenantSchema(raw as unknown as import("../../src/core/migrations.js").MigratableDatabase);
    // The container boots via initModules → module migrate(); the tasks module
    // applies the guarded task_occurrences rebuild (nullable completed_at) that
    // the schema migrations can't express, so mirror it here for parity.
    await ensureTaskOccurrencesTable(raw);
    await ensureListItemsColumns(raw);
    await ensureTaskSchemaCleanup(raw);
    await ensureHolidaysTable(raw);
  }
  const sqlite = drizzleFromSqlite(raw);
  const selectAll = (q: string): Record<string, unknown>[] =>
    (raw.prepare(q) as { all(): unknown[] }).all() as Record<string, unknown>[];

  const reset = async () => {
    const disableFk = "PRAGMA foreign_keys = OFF";
    const enableFk = "PRAGMA foreign_keys = ON";
    raw.exec(disableFk);
    for (const table of ALL_TABLES) raw.exec(`DELETE FROM ${table}`);
    raw.exec(enableFk);
    await ensureTenantSchema(raw as unknown as import("../../src/core/migrations.js").MigratableDatabase);
  };

  return {
    name: "sqlite",
    db: sqlite as unknown as TestDatabase["db"],
    raw: raw as unknown as MigratableDatabase,
    queryAll: (q) => Promise.resolve(selectAll(q)),
    reset,
    close: async () => {
      raw.close();
    },
  };
}

// ---------------------------------------------------------------------------
// D1 (Cloudflare Workers)
// ---------------------------------------------------------------------------

let miniflare: Miniflare | null = null;
let d1Binding: D1Database | null = null;
let r2Binding: R2Bucket | null = null;
let d1Migrated = false;

async function ensureMiniflare(): Promise<D1Database> {
  if (d1Binding) return d1Binding;
  miniflare = new Miniflare({
    modules: true,
    script: `export default { fetch() { return new Response("ok"); } }`,
    // In-memory storage: a previous aborted provisioning (or another vitest
    // worker in the same run) would otherwise leak schema into the default
    // disk-backed location and break the "fresh database" guarantee.
    // (This was `persist` in miniflare 2; v3 spells it per-plugin, and a
    // global `persist` is silently ignored rather than rejected at runtime.)
    d1Persist: false,
    d1Databases: ["CLANBOARD"],
    r2Buckets: ["UPLOADS"],
  });
  d1Binding = await miniflare.getD1Database("CLANBOARD");
  r2Binding = (await miniflare.getR2Bucket("UPLOADS")) as unknown as R2Bucket;
  d1Migrated = false;
  return d1Binding;
}

export async function getTestR2(): Promise<R2Bucket> {
  await ensureMiniflare();
  return r2Binding!;
}

function isD1SyncRace(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return message.includes("message?.id === id") || message.includes("sync-fetch");
}

async function withD1Retry<T>(operation: () => Promise<T>): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt < 10; attempt += 1) {
    try {
      return await operation();
    } catch (error) {
      if (!isD1SyncRace(error)) throw error;
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 50 * (attempt + 1)));
    }
  }
  throw lastError;
}

export async function makeD1Database(): Promise<TestDatabase> {
  const raw = await ensureMiniflare();
  // Module migrate() blocks are multi-statement; real D1 only accepts one
  // statement per prepare/exec, so split exactly like the worker entry does
  // (d1Raw.exec) before handing each statement to the raw binding.
  const d1Sql = {
    exec: async (s: string) => {
      // Miniflare's exec() rejects multi-line DDL, so split into single
      // statements and run each via prepare() — same as the worker entry
      // (d1Raw.exec) does against real D1.
      for (const statement of s
        .split(/;\s*\n/)
        .map((p) => p.trim().replace(/;\s*$/, ""))
        .filter(Boolean)) {
        await withD1Retry(() => raw.prepare(statement).run());
      }
      return undefined;
    },
    prepare: (q: string) =>
      ({
        run: (...args: unknown[]) =>
          withD1Retry(() => raw.prepare(q).bind(...args).run()),
        all: (...args: unknown[]) =>
          withD1Retry(() => raw.prepare(q).bind(...args).all()),
      }) as unknown,
  } as unknown as MigratableDatabase;
  if (!d1Migrated) {
    await preflightEmailIdentity(d1Sql);
    await applyMigrationStatements(d1Sql, "drizzle", { idempotent: true });
    await ensureTenantSchema(d1Sql);
    // Same module-migrate parity as the sqlite harness (see makeSqliteDatabase).
    await ensureTaskOccurrencesTable(d1Sql);
    await ensureListItemsColumns(d1Sql);
    await ensureTaskSchemaCleanup(d1Sql);
    await ensureHolidaysTable(d1Sql);
    d1Migrated = true;
  }
  const d1 = drizzleFromD1(raw);

  const reset = async () => {
    for (const table of ALL_TABLES) {
      await (d1Sql.prepare(`DELETE FROM "${table}"`) as { run(): Promise<unknown> }).run();
    }
    await ensureTenantSchema(d1Sql);
  };

  return {
    name: "d1",
    db: d1 as unknown as TestDatabase["db"],
    raw: d1Sql,
    queryAll: async (q) =>
      (await (d1Sql.prepare(q) as { all(): Promise<{ results: unknown }> }).all())
        .results as unknown as Record<string, unknown>[],
    reset,
    close: async () => {},
  };
}

export async function closeD1() {
  await miniflare?.dispose();
  miniflare = null;
  d1Binding = null;
  r2Binding = null;
}