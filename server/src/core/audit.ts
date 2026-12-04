import { and, desc, eq, gte, like, lte, or, type SQL } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { badRequest } from "./errors.js";
import { auditEntries } from "../schema.js";

export interface AuditFilters {
  query?: string;
  action?: string;
  actorType?: string;
  from?: string;
  to?: string;
  limit?: number;
}

export interface AuditEntryView {
  id: number;
  clanId: number | null;
  actorType: string;
  actorId: number | null;
  action: string;
  targetType: string | null;
  targetId: number | null;
  reason: string | null;
  oldValues: Record<string, unknown>;
  newValues: Record<string, unknown>;
  createdAt: string;
}

function parseValues(value: string | null): Record<string, unknown> {
  if (!value) return {};
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

function view(row: typeof auditEntries.$inferSelect): AuditEntryView {
  return {
    id: row.id,
    clanId: row.clanId,
    actorType: row.actorType,
    actorId: row.actorId,
    action: row.action,
    targetType: row.targetType,
    targetId: row.targetId,
    reason: row.reason,
    oldValues: parseValues(row.oldValues),
    newValues: parseValues(row.newValues),
    createdAt: row.createdAt,
  };
}

function conditionsFor(filters: AuditFilters): SQL[] {
  const conditions: SQL[] = [];
  const query = filters.query?.trim();
  if (query) {
    const pattern = `%${query}%`;
    conditions.push(
      or(
        like(auditEntries.action, pattern),
        like(auditEntries.reason, pattern),
        like(auditEntries.actorType, pattern),
        like(auditEntries.targetType, pattern)
      )!
    );
  }
  if (filters.action?.trim()) conditions.push(like(auditEntries.action, filters.action.trim()));
  if (filters.actorType?.trim()) conditions.push(like(auditEntries.actorType, filters.actorType.trim()));
  if (filters.from?.trim()) conditions.push(gte(auditEntries.createdAt, filters.from.trim()));
  if (filters.to?.trim()) conditions.push(lte(auditEntries.createdAt, filters.to.trim()));
  return conditions;
}

function limitFor(filters: AuditFilters): number {
  const value = filters.limit ?? 200;
  if (!Number.isInteger(value) || value < 1) throw badRequest("Invalid audit limit");
  return Math.min(value, 1000);
}

async function listAudit(db: DbClient, conditions: SQL[], limit: number): Promise<AuditEntryView[]> {
  const base = db.select().from(auditEntries).$dynamic();
  const filtered = conditions.length ? base.where(and(...conditions)) : base;
  const rows = await filtered.orderBy(desc(auditEntries.createdAt), desc(auditEntries.id)).limit(limit).all();
  return rows.map(view);
}

export async function listClanAuditEntries(
  db: DbClient,
  clanId: number,
  filters: AuditFilters = {}
): Promise<AuditEntryView[]> {
  if (!Number.isInteger(clanId) || clanId <= 0) throw badRequest("Invalid clan id");
  return listAudit(db, [eq(auditEntries.clanId, clanId), ...conditionsFor(filters)], limitFor(filters));
}

export async function listInstanceAuditEntries(
  db: DbClient,
  filters: AuditFilters = {}
): Promise<AuditEntryView[]> {
  return listAudit(db, conditionsFor(filters), limitFor(filters));
}
