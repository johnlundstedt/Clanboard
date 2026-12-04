import { and, eq, isNull } from "drizzle-orm";
import type { SocialProviderId } from "./config.js";
import type { DbClient } from "./db.js";
import { conflict, notFound } from "./errors.js";
import type { VerifiedSocialIdentity } from "./social-oidc.js";
import { externalIdentities, users } from "../schema.js";

export type ExternalIdentityRow = typeof externalIdentities.$inferSelect;
export const SOCIAL_PENDING_TTL_MS = 10 * 60 * 1000;

function timestamp(): string {
  return new Date().toISOString();
}

export async function findIdentityBySubject(
  db: DbClient,
  provider: SocialProviderId,
  subject: string
): Promise<ExternalIdentityRow | null> {
  const row = await db
    .select()
    .from(externalIdentities)
    .where(
      and(eq(externalIdentities.provider, provider), eq(externalIdentities.providerSubject, subject))
    )
    .get();
  return row ?? null;
}

export async function findIdentityById(
  db: DbClient,
  identityId: number
): Promise<ExternalIdentityRow | null> {
  const row = await db
    .select()
    .from(externalIdentities)
    .where(eq(externalIdentities.id, identityId))
    .get();
  return row ?? null;
}

export async function findPendingIdentitiesByEmail(
  db: DbClient,
  email: string
): Promise<ExternalIdentityRow[]> {
  return db
    .select()
    .from(externalIdentities)
    .where(and(eq(externalIdentities.email, email), isNull(externalIdentities.userId)))
    .all();
}

export async function createOrRefreshPendingIdentity(
  db: DbClient,
  identity: VerifiedSocialIdentity,
  ttlMs = SOCIAL_PENDING_TTL_MS
): Promise<ExternalIdentityRow> {
  const existing = await findIdentityBySubject(db, identity.provider, identity.subject);
  const now = timestamp();
  const values = {
    email: identity.email,
    emailVerifiedAt: identity.emailVerifiedAt,
    lastUsedAt: now,
    pendingExpiresAt: new Date(Date.now() + ttlMs).toISOString(),
  };
  if (existing) {
    if (existing.userId) return existing;
    await db
      .update(externalIdentities)
      .set(values)
      .where(eq(externalIdentities.id, existing.id))
      .run();
    return (
      (await findIdentityById(db, existing.id)) ?? {
        ...existing,
        ...values,
      }
    );
  }
  const inserted = await db
    .insert(externalIdentities)
    .values({
      provider: identity.provider,
      providerSubject: identity.subject,
      userId: null,
      ...values,
    })
    .returning()
    .get();
  return inserted;
}

export async function linkIdentityToUser(
  db: DbClient,
  identityId: number,
  userId: number,
  clanId: number
): Promise<ExternalIdentityRow> {
  const identity = await findIdentityById(db, identityId);
  if (!identity) throw notFound("Social identity not found");
  const user = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, userId), eq(users.clanId, clanId)))
    .get();
  if (!user) throw notFound("Not found");
  if (identity.userId && identity.userId !== userId) {
    throw conflict("Social identity is linked to another user");
  }
  if (identity.userId === userId) return identity;
  await db
    .update(externalIdentities)
    .set({ userId, pendingExpiresAt: null, lastUsedAt: timestamp() })
    .where(eq(externalIdentities.id, identityId))
    .run();
  return (await findIdentityById(db, identityId)) as ExternalIdentityRow;
}

export async function touchIdentity(db: DbClient, identityId: number): Promise<void> {
  await db
    .update(externalIdentities)
    .set({ lastUsedAt: timestamp() })
    .where(eq(externalIdentities.id, identityId))
    .run();
}

export async function listLinkedIdentities(
  db: DbClient,
  userId: number
): Promise<ExternalIdentityRow[]> {
  return db
    .select()
    .from(externalIdentities)
    .where(eq(externalIdentities.userId, userId))
    .all();
}

export async function unlinkIdentity(
  db: DbClient,
  identityId: number,
  userId: number
): Promise<void> {
  await db
    .delete(externalIdentities)
    .where(and(eq(externalIdentities.id, identityId), eq(externalIdentities.userId, userId)))
    .run();
}
