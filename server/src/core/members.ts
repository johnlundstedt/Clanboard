import { and, eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { notFound } from "./errors.js";
import { membersRoles, roleModules, userModules, users } from "../schema.js";

// Per-member module override helpers and role grant readers, portable over
// better-sqlite3 and D1. These are the DbClient twins of the raw db.js
// functions the admin + auth modules used to share.

function safeCaps(json: string | null): Record<string, unknown> {
  if (!json) return {};
  try {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

// Explicit per-member overrides: [{ name, enabled }]
export async function memberModuleOverrides(db: DbClient, userId: number, clanId = 1) {
  const rows = await db
    .select()
    .from(userModules)
    .where(and(eq(userModules.clanId, clanId), eq(userModules.userId, userId)))
    .all();
  return rows.map((r) => ({ name: r.name, enabled: !!r.enabled }));
}

// Set a per-member module override. enabled=true/false writes an override row;
// enabled=null deletes it (back to inheriting the role or global state).
export async function setMemberModule(
  db: DbClient,
  userId: number,
  moduleName: string,
  enabled: unknown,
  clanId = 1
) {
  const user = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.clanId, clanId)))
    .get();
  if (!user) throw notFound("Not found");
  if (enabled == null) {
    await db
      .delete(userModules)
      .where(
        and(
          eq(userModules.clanId, clanId),
          eq(userModules.userId, userId),
          eq(userModules.name, moduleName)
        )
      )
      .run();
  } else {
    await db
      .insert(userModules)
      .values({ clanId, userId, name: moduleName, enabled: Boolean(enabled) })
      .onConflictDoUpdate({
        target: [userModules.clanId, userModules.userId, userModules.name],
        set: { enabled: Boolean(enabled) },
      })
      .run();
  }
}

export interface RoleWire {
  id: number;
  name: string;
  modules: { name: string; enabled: boolean; caps: Record<string, unknown> }[];
}

export async function getRole(db: DbClient, id: number, clanId = 1): Promise<RoleWire | null> {
  const row = await db
    .select()
    .from(membersRoles)
    .where(and(eq(membersRoles.clanId, clanId), eq(membersRoles.id, id)))
    .get();
  if (!row) return null;
  return { id: row.id, name: row.name, modules: [] };
}

// Module grants for a role: [{ name, enabled, caps }]
export async function listRoleGrants(db: DbClient, roleId: number, clanId = 1) {
  const rows = await db
    .select()
    .from(roleModules)
    .where(and(eq(roleModules.clanId, clanId), eq(roleModules.roleId, roleId)))
    .orderBy(roleModules.name)
    .all();
  return rows.map((r) => ({
    name: r.name,
    enabled: !!r.enabled,
    caps: safeCaps(r.caps),
  }));
}

// A role with its module grants attached (the admin UI's role shape).
export async function roleWithGrants(
  db: DbClient,
  row: RoleWire | null,
  clanId = 1
): Promise<RoleWire | null> {
  if (!row) return null;
  return { id: row.id, name: row.name, modules: await listRoleGrants(db, row.id, clanId) };
}