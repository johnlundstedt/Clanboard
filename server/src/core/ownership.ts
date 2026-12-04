import { and, asc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { badRequest, forbidden } from "./errors.js";
import { normalizeEmail } from "./email-address.js";
import { auditEntries, billingIdentities, users } from "../schema.js";

export interface OwnerSummary {
  id: number;
  name: string;
  email: string | null;
}

export async function getClanOwner(db: DbClient, clanId: number): Promise<OwnerSummary | null> {
  const identity = await db
    .select({ email: billingIdentities.email })
    .from(billingIdentities)
    .where(eq(billingIdentities.clanId, clanId))
    .get();
  const email = normalizeEmail(identity?.email);
  const owner = email
    ? await db
        .select({ id: users.id, name: users.name, email: users.email })
        .from(users)
        .where(
          and(
            eq(users.clanId, clanId),
            eq(users.isAdmin, true),
            sql`lower(${users.email}) = ${email}`
          )
        )
        .get()
    : null;
  return (
    owner ??
    (await db
      .select({ id: users.id, name: users.name, email: users.email })
      .from(users)
      .where(and(eq(users.clanId, clanId), eq(users.isAdmin, true)))
      .orderBy(asc(users.id))
      .get()) ??
    null
  );
}

export async function listTransferTargets(
  db: DbClient,
  clanId: number,
  excludeUserId?: number
): Promise<OwnerSummary[]> {
  const conditions = [
    eq(users.clanId, clanId),
    eq(users.isAdmin, true),
    eq(users.loginEnabled, true),
    eq(users.isKiosk, false),
    eq(users.systemAccount, false),
    eq(users.locked, false),
    isNotNull(users.email),
    isNotNull(users.passwordHash),
  ];
  if (excludeUserId !== undefined) conditions.push(ne(users.id, excludeUserId));
  const rows = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(and(...conditions))
    .orderBy(asc(users.id))
    .all();
  return rows.filter((row) => !!normalizeEmail(row.email));
}

async function assertClanAdmin(db: DbClient, clanId: number, userId: number): Promise<void> {
  const member = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.clanId, clanId), eq(users.isAdmin, true)))
    .get();
  if (!member) throw forbidden("Admin required");
}

export async function assertAnotherAdminRemains(
  db: DbClient,
  clanId: number,
  excludeUserId: number
): Promise<void> {
  const admins = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.clanId, clanId),
        eq(users.isAdmin, true),
        eq(users.isKiosk, false),
        eq(users.systemAccount, false),
        ne(users.id, excludeUserId)
      )
    )
    .all();
  if (admins.length === 0) throw badRequest("At least one admin must remain in the clan");
}

export async function syncClanOwnerEmail(
  db: DbClient,
  clanId: number,
  userId: number,
  emailInput: unknown
): Promise<void> {
  const owner = await getClanOwner(db, clanId);
  if (!owner || owner.id !== userId) return;
  const email = normalizeEmail(emailInput);
  if (!email) throw badRequest("The clan owner needs an email address");
  const existing = await db
    .select({ id: billingIdentities.id, clanId: billingIdentities.clanId })
    .from(billingIdentities)
    .where(eq(billingIdentities.email, email))
    .get();
  if (existing && existing.clanId !== clanId) {
    throw badRequest("That email is already the primary contact for another clan");
  }
  await db
    .update(billingIdentities)
    .set({ email })
    .where(eq(billingIdentities.clanId, clanId))
    .run();
}

export interface OwnershipTransferInput {
  actorUserId: number;
  reason?: string;
  now?: string;
}

export async function transferClanOwnership(
  db: DbClient,
  clanId: number,
  targetUserId: number,
  input: OwnershipTransferInput
) {
  await assertClanAdmin(db, clanId, input.actorUserId);
  const target = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      isAdmin: users.isAdmin,
      loginEnabled: users.loginEnabled,
      passwordHash: users.passwordHash,
      isKiosk: users.isKiosk,
      systemAccount: users.systemAccount,
      locked: users.locked,
    })
    .from(users)
    .where(and(eq(users.id, targetUserId), eq(users.clanId, clanId)))
    .get();
  if (!target) throw badRequest("Transfer target must be an admin in this clan");
  if (
    !target.isAdmin ||
    !target.loginEnabled ||
    !target.passwordHash ||
    target.isKiosk ||
    target.systemAccount ||
    target.locked
  ) {
    throw badRequest("Transfer target must be an active admin in this clan");
  }
  const email = normalizeEmail(target.email);
  if (!email) throw badRequest("Transfer target needs an email address");
  const previous = await getClanOwner(db, clanId);
  if (previous?.id === target.id) throw badRequest("That member is already the clan owner");
  const existing = await db
    .select({ id: billingIdentities.id, clanId: billingIdentities.clanId })
    .from(billingIdentities)
    .where(eq(billingIdentities.email, email))
    .get();
  if (existing && existing.clanId !== clanId) {
    throw badRequest("That email is already the primary contact for another clan");
  }
  const identity = await db
    .select({ id: billingIdentities.id })
    .from(billingIdentities)
    .where(eq(billingIdentities.clanId, clanId))
    .get();
  if (!identity) throw badRequest("This clan has no billing identity to transfer");
  const now = input.now ?? new Date().toISOString();
  await db
    .update(billingIdentities)
    .set({ email })
    .where(eq(billingIdentities.clanId, clanId))
    .run();
  await db.insert(auditEntries).values({
    clanId,
    actorType: "member",
    actorId: input.actorUserId,
    action: "clan.ownership_transfer",
    targetType: "member",
    targetId: target.id,
    reason: input.reason?.trim() || "ownership transfer",
    oldValues: JSON.stringify({
      owner_id: previous?.id ?? null,
      billing_email: previous?.email ?? null,
    }),
    newValues: JSON.stringify({ owner_id: target.id, billing_email: email }),
    createdAt: now,
  }).run();
  return {
    ok: true,
    owner: { id: target.id, name: target.name, email: target.email },
    previous_owner: previous,
    billing_email: email,
  };
}
