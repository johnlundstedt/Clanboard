import type { BaseSQLiteDatabase } from "drizzle-orm/sqlite-core";
import { and, eq } from "drizzle-orm";
import { clans, modules, settings } from "../schema.js";

// One async-style Drizzle interface that works on both the container backend
// (better-sqlite3, sync) and the Cloudflare backend (D1, async). Awaiting a
// synchronous value is a no-op, so every core function is `async` and reads the
// same on both targets.
export type DbClient = BaseSQLiteDatabase<"sync" | "async", unknown, Record<string, never>>;

export const DEFAULT_MODULE_NAMES = [
  "dashboard",
  "tasks",
  "lists",
  "meal-plan",
  "calendar",
  "admin",
] as const;

export async function isModuleEnabled(db: DbClient, name: string, clanId = 1): Promise<boolean> {
  const row = await db
    .select({ enabled: modules.enabled })
    .from(modules)
    .where(and(eq(modules.clanId, clanId), eq(modules.name, name)))
    .get();
  // default enabled if not yet registered in the table
  return row ? !!row.enabled : true;
}

export async function ensureModuleRow(db: DbClient, name: string, clanId = 1): Promise<void> {
  await db.insert(modules).values({ clanId, name, enabled: true }).onConflictDoNothing().run();
}

export async function ensureDefaultModuleRows(db: DbClient, clanId: number): Promise<void> {
  await db
    .insert(modules)
    .values(DEFAULT_MODULE_NAMES.map((name) => ({ clanId, name, enabled: true })))
    .onConflictDoNothing()
    .run();
}

export async function ensureDefaultModulesForAllClans(db: DbClient): Promise<void> {
  const clanRows = await db.select({ id: clans.id }).from(clans).all();
  for (const clan of clanRows) {
    await ensureDefaultModuleRows(db, clan.id);
  }
}

export async function getSetting(db: DbClient, key: string, clanId = 1): Promise<string | null> {
  const row = await db
    .select({ value: settings.value })
    .from(settings)
    .where(and(eq(settings.clanId, clanId), eq(settings.key, key)))
    .get();
  return row?.value ?? null;
}

export async function setSetting(
  db: DbClient,
  key: string,
  value: string | null,
  clanId = 1
): Promise<void> {
  await db
    .insert(settings)
    .values({ clanId, key, value })
    .onConflictDoUpdate({ target: [settings.clanId, settings.key], set: { value } })
    .run();
}