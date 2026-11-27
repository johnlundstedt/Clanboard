import { eq, sql } from "drizzle-orm";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, forbidden } from "./errors.js";
import { assertOperator } from "./operators.js";
import { auditEntries, clans, users } from "../schema.js";

const EXPORT_TABLES: Record<string, string> = {
  billing_events: "clan_id",
  billing_identities: "clan_id",
  calendar_cache: "clan_id",
  calendar_connections: "clan_id",
  holidays: "clan_id",
  invitations: "clan_id",
  kiosk_devices: "clan_id",
  list_items: "clan_id",
  lists: "clan_id",
  meal_plan: "clan_id",
  member_roles: "clan_id",
  modules: "clan_id",
  role_modules: "clan_id",
  settings: "clan_id",
  task_assignees: "clan_id",
  task_categories: "clan_id",
  task_occurrences: "clan_id",
  tasks: "clan_id",
  user_modules: "clan_id",
  users: "clan_id",
  audit_entries: "clan_id",
};

const DELETABLE_TABLES = Object.keys(EXPORT_TABLES).filter((table) => table !== "audit_entries");

export interface ClanLifecycleStatus {
  clanId: number;
  anchorAt: string;
  graceExpiresAt: string;
  graceEnded: boolean;
  graceDays: number;
  deletedAt: string | null;
  anonymizedAt: string | null;
}

export interface ClanExport {
  format: "clanboard-export-v1";
  clanId: number;
  exportedAt: string;
  tables: Record<string, Record<string, unknown>[]>;
}

function timestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const time = Date.parse(normalized);
  return Number.isFinite(time) ? time : null;
}

async function getClan(db: DbClient, clanId: number) {
  const clan = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  if (!clan) throw badRequest("Clan not found");
  return clan;
}

export async function getClanLifecycleStatus(
  db: DbClient,
  clanId: number,
  nowInput?: string
): Promise<ClanLifecycleStatus> {
  const clan = await getClan(db, clanId);
  const graceDays = getConfig().deletionGraceDays;
  const operational = timestamp(clan.operationalStatusChangedAt);
  const billing = timestamp(clan.billingStatusChangedAt);
  const anchorMs = Math.max(operational ?? 0, billing ?? 0);
  const anchorAt = new Date(anchorMs).toISOString();
  const graceMs = anchorMs + graceDays * 24 * 60 * 60 * 1000;
  const nowMs = timestamp(nowInput) ?? Date.now();
  return {
    clanId,
    anchorAt,
    graceExpiresAt: new Date(graceMs).toISOString(),
    graceEnded: nowMs >= graceMs,
    graceDays,
    deletedAt: clan.deletedAt,
    anonymizedAt: clan.anonymizedAt,
  };
}

async function assertGrace(db: DbClient, clanId: number, input: LifecycleInput): Promise<ClanLifecycleStatus> {
  const status = await getClanLifecycleStatus(db, clanId, input.now);
  if (status.graceEnded) return status;
  if (input.override) {
    if (!input.reason?.trim()) throw badRequest("An audit reason is required to override the grace period");
    return status;
  }
  throw forbidden(
    `Deletion grace period ends ${status.graceExpiresAt}. Wait or provide an explicit override reason.`
  );
}

async function writeAudit(
  db: DbClient,
  input: {
    clanId: number | null;
    actorType: "member" | "operator";
    actorId: number;
    action: string;
    targetId?: number;
    reason?: string;
    oldValues: Record<string, unknown>;
    newValues: Record<string, unknown>;
    now: string;
  }
): Promise<void> {
  await db
    .insert(auditEntries)
    .values({
      clanId: input.clanId,
      actorType: input.actorType,
      actorId: input.actorId,
      action: input.action,
      targetType: "clan",
      targetId: input.targetId ?? input.clanId,
      reason: input.reason?.trim() || `${input.actorType} ${input.action}`,
      oldValues: JSON.stringify(input.oldValues),
      newValues: JSON.stringify(input.newValues),
      createdAt: input.now,
    })
    .run();
}

async function assertClanAdmin(db: DbClient, clanId: number, userId: number): Promise<void> {
  if (!Number.isInteger(userId) || userId <= 0) throw forbidden("Admin required");
  const member = await db
    .select({ isAdmin: users.isAdmin })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  if (!member?.isAdmin || member.isAdmin !== true) throw forbidden("Admin required");
  const clan = await db.select({ id: clans.id }).from(clans).where(eq(clans.id, clanId)).get();
  if (!clan) throw forbidden("Admin required");
}

export async function exportClanDataForAdmin(
  db: DbClient,
  clanId: number,
  userId: number,
  nowInput?: string
): Promise<ClanExport> {
  await assertClanAdmin(db, clanId, userId);
  const now = nowInput ?? new Date().toISOString();
  const data = await exportClanData(db, clanId, now);
  await writeAudit(db, {
    clanId,
    actorType: "member",
    actorId: userId,
    action: "clan.export",
    oldValues: { table_count: Object.keys(data.tables).length },
    newValues: { exported_at: now },
    now,
  });
  return data;
}

export async function exportClanData(db: DbClient, clanId: number, nowInput?: string): Promise<ClanExport> {
  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const [table, column] of Object.entries(EXPORT_TABLES)) {
    const rows = await db.all(
      sql`SELECT * FROM ${sql.identifier(table)} WHERE ${sql.identifier(column)} = ${clanId}`
    );
    tables[table] = rows as Record<string, unknown>[];
  }
  return {
    format: "clanboard-export-v1",
    clanId,
    exportedAt: nowInput ?? new Date().toISOString(),
    tables,
  };
}

export interface LifecycleInput {
  operatorId: number;
  reason?: string;
  override?: boolean;
  now?: string;
}

export async function operatorExportClan(
  db: DbClient,
  clanId: number,
  input: LifecycleInput
): Promise<ClanExport> {
  await assertOperator(db, input.operatorId);
  const status = await assertGrace(db, clanId, input);
  const now = input.now ?? new Date().toISOString();
  const data = await exportClanData(db, clanId, now);
  await writeAudit(db, {
    clanId,
    actorType: "operator",
    actorId: input.operatorId,
    action: "operator.export_clan",
    reason: input.reason,
    oldValues: { grace_ended: status.graceEnded, override: !!input.override },
    newValues: { exported_at: now },
    now,
  });
  return data;
}

export async function operatorAnonymizeClan(db: DbClient, clanId: number, input: LifecycleInput) {
  await assertOperator(db, input.operatorId);
  const status = await assertGrace(db, clanId, input);
  const clan = await getClan(db, clanId);
  if (clan.anonymizedAt) throw badRequest("Clan has already been anonymized");
  const now = input.now ?? new Date().toISOString();
  await db.run(sql`
    UPDATE ${sql.identifier("users")}
    SET name = 'Anonymized member', email = NULL, password_hash = NULL,
        photo_url = NULL, birthday = NULL, login_enabled = 0, locked = 0
    WHERE clan_id = ${clanId}
  `);
  await db.run(sql`
    UPDATE ${sql.identifier("billing_identities")}
    SET email = ${`anonymized-${clanId}@invalid.local`}, verification_token_hash = NULL,
        stripe_customer_id = NULL, stripe_subscription_id = NULL
    WHERE clan_id = ${clanId}
  `);
  await db.run(sql`UPDATE ${sql.identifier("kiosk_devices")} SET label = 'Anonymized device', token_hash = NULL WHERE clan_id = ${clanId}`);
  await db.run(sql`UPDATE ${sql.identifier("calendar_connections")} SET label = NULL, api_key = NULL, calendar_id = 'anonymized', last_sync_error = NULL WHERE clan_id = ${clanId}`);
  await db.run(sql`UPDATE ${sql.identifier("settings")} SET value = NULL WHERE clan_id = ${clanId}`);
  await db.run(sql`UPDATE ${sql.identifier("tasks")} SET name = 'Anonymized task', description = NULL WHERE clan_id = ${clanId}`);
  await db.run(sql`UPDATE ${sql.identifier("list_items")} SET text = 'Anonymized item', added_by = NULL WHERE clan_id = ${clanId}`);
  await db.run(sql`UPDATE ${sql.identifier("meal_plan")} SET text = NULL WHERE clan_id = ${clanId}`);
  await db.run(sql`UPDATE ${sql.identifier("holidays")} SET name = 'Anonymized holiday' WHERE clan_id = ${clanId}`);
  await db
    .update(clans)
    .set({ anonymizedAt: now, updatedAt: now })
    .where(eq(clans.id, clanId))
    .run();
  await writeAudit(db, {
    clanId,
    actorType: "operator",
    actorId: input.operatorId,
    action: "operator.anonymize_clan",
    reason: input.reason,
    oldValues: { anonymized_at: clan.anonymizedAt, grace_ended: status.graceEnded, override: !!input.override },
    newValues: { anonymized_at: now },
    now,
  });
  return { ok: true, anonymized_at: now };
}

export async function operatorDeleteClan(db: DbClient, clanId: number, input: LifecycleInput) {
  await assertOperator(db, input.operatorId);
  const status = await assertGrace(db, clanId, input);
  const clan = await getClan(db, clanId);
  const now = input.now ?? new Date().toISOString();
  for (const table of DELETABLE_TABLES) {
    await db.run(sql`DELETE FROM ${sql.identifier(table)} WHERE clan_id = ${clanId}`);
  }
  await db.delete(clans).where(eq(clans.id, clanId)).run();
  await writeAudit(db, {
    clanId: null,
    actorType: "operator",
    actorId: input.operatorId,
    action: "operator.delete_clan",
    targetId: clanId,
    reason: input.reason,
    oldValues: {
      slug: clan.slug,
      name: clan.name,
      deleted_at: clan.deletedAt,
      grace_ended: status.graceEnded,
      override: !!input.override,
    },
    newValues: { deleted_at: now },
    now,
  });
  return { ok: true, deleted_at: now };
}
