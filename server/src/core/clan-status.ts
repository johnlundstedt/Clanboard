import { desc, eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { forbidden, notFound } from "./errors.js";
import { billingIdentities, clans } from "../schema.js";

export type OperationalStatus = "active" | "suspended" | "disabled";
export type BillingStatus = "trialing" | "active" | "past_due" | "canceled";
export type ReadOnlyReason =
  | "operational_status"
  | "unverified"
  | "trial_expired"
  | "billing_status"
  | null;

export interface ClanAccess {
  clanId: number;
  operationalStatus: OperationalStatus;
  billingStatus: BillingStatus;
  statusReason: string | null;
  billingEmail: string | null;
  verified: boolean;
  trialEndsAt: string | null;
  trialExpired: boolean;
  readOnly: boolean;
  readOnlyReason: ReadOnlyReason;
  disabled: boolean;
}

function isExpired(value: string | null): boolean {
  if (!value) return false;
  const normalized = value.includes("T") ? value : `${value.replace(" ", "T")}Z`;
  const time = Date.parse(normalized);
  return Number.isFinite(time) && time <= Date.now();
}

export async function listWritableClanIds(db: DbClient): Promise<number[]> {
  const rows = await db.select({ id: clans.id }).from(clans).all();
  const ids: number[] = [];
  for (const row of rows) {
    const access = await getClanAccess(db, row.id);
    if (!access.disabled && !access.readOnly) ids.push(row.id);
  }
  return ids;
}

export async function getClanAccess(db: DbClient, clanId: number): Promise<ClanAccess> {
  const clan = await db
    .select({
      operationalStatus: clans.operationalStatus,
      billingStatus: clans.billingStatus,
      statusReason: clans.statusReason,
    })
    .from(clans)
    .where(eq(clans.id, clanId))
    .get();
  if (!clan) throw notFound("Clan not found");

  const identity = await db
    .select({
      email: billingIdentities.email,
      verifiedAt: billingIdentities.verifiedAt,
      trialEndsAt: billingIdentities.trialEndsAt,
    })
    .from(billingIdentities)
    .where(eq(billingIdentities.clanId, clanId))
    .orderBy(desc(billingIdentities.id))
    .get();

  const operationalStatus = clan.operationalStatus as OperationalStatus;
  const billingStatus = clan.billingStatus as BillingStatus;
  const billingEmail = identity?.email ?? null;
  const verified = !identity || !!identity.verifiedAt;
  const trialEndsAt = identity?.trialEndsAt ?? null;
  const trialExpired = billingStatus === "trialing" && isExpired(trialEndsAt);
  const readOnlyReason: ReadOnlyReason =
    operationalStatus === "suspended"
      ? "operational_status"
      : !verified
        ? "unverified"
        : trialExpired
          ? "trial_expired"
          : billingStatus === "past_due" || billingStatus === "canceled"
            ? "billing_status"
            : null;

  return {
    clanId,
    operationalStatus,
    billingStatus,
    statusReason: clan.statusReason,
    billingEmail,
    verified,
    trialEndsAt,
    trialExpired,
    readOnly: readOnlyReason !== null,
    readOnlyReason,
    disabled: operationalStatus === "disabled",
  };
}

export function disabledMessage(): string {
  return "This clan is disabled. Contact an instance operator for access.";
}

export function readOnlyMessage(access: ClanAccess): string {
  const reason = access.statusReason ? ` Reason: ${access.statusReason}` : "";
  if (access.readOnlyReason === "unverified") {
    return "Verify the clan's billing email to unlock writing and start the trial.";
  }
  if (access.readOnlyReason === "trial_expired") {
    return `The clan trial has expired. Upgrade to continue making changes.${reason}`;
  }
  if (access.readOnlyReason === "billing_status") {
    return `Billing requires attention, so this clan is read-only. Update payment details to restore full access.${reason}`;
  }
  return `This clan is suspended and is read-only.${reason}`;
}

export async function assertClanEnabled(db: DbClient, clanId: number): Promise<ClanAccess> {
  const access = await getClanAccess(db, clanId);
  if (access.disabled) throw forbidden(disabledMessage());
  return access;
}

export async function assertClanWritable(db: DbClient, clanId: number): Promise<ClanAccess> {
  const access = await getClanAccess(db, clanId);
  if (access.disabled) throw forbidden(disabledMessage());
  if (access.readOnly) throw forbidden(readOnlyMessage(access));
  return access;
}
