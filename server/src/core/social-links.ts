import { and, eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { conflict, notFound } from "./errors.js";
import {
  findIdentityById,
  linkIdentityToUser,
  listLinkedIdentities,
  unlinkIdentity,
  type ExternalIdentityRow,
} from "./social-identities.js";
import { auditEntries, users } from "../schema.js";

export interface SocialLinkActor {
  id: number;
  clanId: number;
}

export interface SignInMethods {
  password: boolean;
  providers: string[];
}

async function findActorUser(
  db: DbClient,
  actor: SocialLinkActor
): Promise<typeof users.$inferSelect> {
  const user = await db
    .select()
    .from(users)
    .where(and(eq(users.id, actor.id), eq(users.clanId, actor.clanId)))
    .get();
  if (!user) throw notFound("Not found");
  return user;
}

async function writeAudit(
  db: DbClient,
  input: {
    clanId: number;
    actorId: number;
    action: string;
    identity: ExternalIdentityRow;
  }
): Promise<void> {
  const createdAt = new Date().toISOString();
  await db.insert(auditEntries).values({
    clanId: input.clanId,
    actorType: "user",
    actorId: input.actorId,
    action: input.action,
    targetType: "user",
    targetId: input.actorId,
    reason: `${input.identity.provider} sign-in method`,
    oldValues: null,
    newValues: JSON.stringify({
      identity_id: input.identity.id,
      provider: input.identity.provider,
      email: input.identity.email,
    }),
    createdAt,
  });
}

export async function linkSocialIdentity(
  db: DbClient,
  identityId: number,
  actor: SocialLinkActor
): Promise<ExternalIdentityRow> {
  const identity = await findIdentityById(db, identityId);
  if (!identity) throw notFound("Social identity not found");
  if (identity.userId && identity.userId !== actor.id) {
    throw conflict("Social identity is linked to another account");
  }
  const user = await findActorUser(db, actor);
  const linked =
    identity.userId === user.id
      ? identity
      : await linkIdentityToUser(db, identityId, user.id, user.clanId);
  if (identity.userId !== user.id) {
    await writeAudit(db, {
      clanId: user.clanId,
      actorId: user.id,
      action: "social_identity_linked",
      identity: linked,
    });
  }
  return linked;
}

export async function unlinkSocialIdentity(
  db: DbClient,
  identityId: number,
  actor: SocialLinkActor
): Promise<void> {
  const identity = await findIdentityById(db, identityId);
  if (!identity || identity.userId !== actor.id) throw notFound("Social identity not found");
  const user = await findActorUser(db, actor);
  const linked = await listLinkedIdentities(db, user.id);
  if (!user.passwordHash && linked.length <= 1) {
    throw conflict("Add a password or link another sign-in method before unlinking");
  }
  await unlinkIdentity(db, identityId, user.id);
  await writeAudit(db, {
    clanId: user.clanId,
    actorId: user.id,
    action: "social_identity_unlinked",
    identity,
  });
}

export async function findLinkedIdentityByProvider(
  db: DbClient,
  actor: SocialLinkActor,
  provider: string
): Promise<ExternalIdentityRow | null> {
  await findActorUser(db, actor);
  const identities = await listLinkedIdentities(db, actor.id);
  return identities.find((identity) => identity.provider === provider) ?? null;
}

export async function remainingSignInMethods(
  db: DbClient,
  actor: SocialLinkActor
): Promise<SignInMethods> {
  const user = await findActorUser(db, actor);
  const linked = await listLinkedIdentities(db, user.id);
  return {
    password: !!user.passwordHash,
    providers: linked.map((identity) => identity.provider),
  };
}
