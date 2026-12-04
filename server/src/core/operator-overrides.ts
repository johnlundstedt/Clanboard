import { eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { badRequest } from "./errors.js";
import { assertOperator, requireOperatorInput } from "./operators.js";
import { getClanPricing, setClanPricingOverride } from "./pricing.js";
import { getClanQuotas } from "./quotas.js";
import { auditEntries, clans } from "../schema.js";

type AuditValues = Record<string, unknown>;

async function writeAudit(
  db: DbClient,
  input: {
    clanId: number;
    operatorId: number;
    action: string;
    reason: string;
    oldValues: AuditValues;
    newValues: AuditValues;
    now: string;
  }
): Promise<void> {
  await db
    .insert(auditEntries)
    .values({
      clanId: input.clanId,
      actorType: "operator",
      actorId: input.operatorId,
      action: input.action,
      targetType: "clan",
      targetId: input.clanId,
      reason: input.reason,
      oldValues: JSON.stringify(input.oldValues),
      newValues: JSON.stringify(input.newValues),
      createdAt: input.now,
    })
    .run();
}

function positive(value: unknown, name: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value <= 0) {
    throw badRequest(`${name} must be a positive integer`);
  }
  return value;
}

function optionalQuota(value: unknown, name: string): number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null || value === "") return null;
  return positive(value, name);
}

export interface OperatorOverrideInput {
  operatorId: number;
  reason: string;
  now?: string;
}

export interface PricingOverrideInput extends OperatorOverrideInput {
  monthly?: number;
  yearly?: number;
}

export async function operatorSetPricingOverride(
  db: DbClient,
  clanId: number,
  input: PricingOverrideInput
) {
  await assertOperator(db, input.operatorId);
  const reason = requireOperatorInput(input.reason);
  const before = await getClanPricing(db, clanId);
  const updated = await setClanPricingOverride(db, clanId, {
    monthly: input.monthly === undefined ? undefined : positive(input.monthly, "Monthly price"),
    yearly: input.yearly === undefined ? undefined : positive(input.yearly, "Yearly price"),
  });
  const now = input.now ?? new Date().toISOString();
  await writeAudit(db, {
    clanId,
    operatorId: input.operatorId,
    action: "operator.override_pricing",
    reason,
    oldValues: {
      monthly: before.monthly,
      yearly: before.yearly,
      overridden: before.overridden,
    },
    newValues: { monthly: updated.monthly, yearly: updated.yearly, overridden: true },
    now,
  });
  return updated;
}

export interface StatusOverrideInput extends OperatorOverrideInput {
  operationalStatus: unknown;
  statusReason?: string;
}

const OPERATIONAL_STATUSES = ["active", "suspended", "disabled"] as const;

export async function operatorSetStatusOverride(
  db: DbClient,
  clanId: number,
  input: StatusOverrideInput
) {
  await assertOperator(db, input.operatorId);
  const reason = requireOperatorInput(input.reason);
  if (
    typeof input.operationalStatus !== "string" ||
    !OPERATIONAL_STATUSES.includes(input.operationalStatus as (typeof OPERATIONAL_STATUSES)[number])
  ) {
    throw badRequest("Operational status must be active, suspended, or disabled");
  }
  const before = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  if (!before) throw badRequest("Clan not found");
  const now = input.now ?? new Date().toISOString();
  const visibleReason = input.statusReason?.trim() || null;
  await db
    .update(clans)
    .set({
      operationalStatus: input.operationalStatus,
      statusReason: visibleReason,
      operationalStatusChangedAt: now,
      updatedAt: now,
    })
    .where(eq(clans.id, clanId))
    .run();
  await writeAudit(db, {
    clanId,
    operatorId: input.operatorId,
    action: "operator.override_status",
    reason,
    oldValues: {
      operational_status: before.operationalStatus,
      status_reason: before.statusReason,
      billing_status: before.billingStatus,
    },
    newValues: {
      operational_status: input.operationalStatus,
      status_reason: visibleReason,
      billing_status: before.billingStatus,
    },
    now,
  });
  return {
    operationalStatus: input.operationalStatus,
    statusReason: visibleReason,
    billingStatus: before.billingStatus,
  };
}

export interface QuotaOverrideInput extends OperatorOverrideInput {
  memberQuota?: number | null;
  calendarQuota?: number | null;
  uploadQuota?: number | null;
}

export async function operatorSetQuotaOverrides(
  db: DbClient,
  clanId: number,
  input: QuotaOverrideInput
) {
  await assertOperator(db, input.operatorId);
  const reason = requireOperatorInput(input.reason);
  const before = await getClanQuotas(db, clanId);
  const updates: Record<string, number | null> = {};
  const memberQuota = optionalQuota(input.memberQuota, "Member quota");
  const calendarQuota = optionalQuota(input.calendarQuota, "Calendar quota");
  const uploadQuota = optionalQuota(input.uploadQuota, "Upload quota");
  if (memberQuota !== undefined) updates.memberQuota = memberQuota;
  if (calendarQuota !== undefined) updates.calendarQuota = calendarQuota;
  if (uploadQuota !== undefined) updates.uploadQuota = uploadQuota;
  if (Object.keys(updates).length === 0) throw badRequest("At least one quota is required");

  const now = input.now ?? new Date().toISOString();
  await db
    .update(clans)
    .set({ ...updates, updatedAt: now })
    .where(eq(clans.id, clanId))
    .run();
  const after = await getClanQuotas(db, clanId);
  await writeAudit(db, {
    clanId,
    operatorId: input.operatorId,
    action: "operator.override_quotas",
    reason,
    oldValues: {
      members: before.members,
      calendars: before.calendars,
      upload_bytes: before.uploadBytes,
    },
    newValues: {
      members: after.members,
      calendars: after.calendars,
      upload_bytes: after.uploadBytes,
    },
    now,
  });
  return after;
}
