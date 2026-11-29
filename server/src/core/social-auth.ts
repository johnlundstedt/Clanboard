import { and, eq } from "drizzle-orm";
import { activateOwnerOnFirstLogin, type AuthUserRow } from "./auth.js";
import type { DbClient } from "./db.js";
import { conflict, forbidden } from "./errors.js";
import type { VerifiedSocialIdentity } from "./social-oidc.js";
import {
  createOrRefreshPendingIdentity,
  findIdentityBySubject,
  linkIdentityToUser,
  touchIdentity,
  type ExternalIdentityRow,
} from "./social-identities.js";
import { clans, instanceOperators, users } from "../schema.js";

export interface SocialActor {
  id: number;
  clanId: number;
  impersonating?: boolean;
}

export type SocialResolution =
  | { outcome: "signed-in"; user: AuthUserRow; identity: ExternalIdentityRow }
  | { outcome: "explicit-link"; identity: ExternalIdentityRow; actor: SocialActor }
  | { outcome: "pending-signup"; identity: ExternalIdentityRow };

function toAuthUser(row: typeof users.$inferSelect): AuthUserRow {
  return {
    id: row.id,
    clan_id: row.clanId,
    name: row.name,
    photo_url: row.photoUrl,
    birthday: row.birthday,
    gender: row.gender,
    role_id: row.roleId,
    nav_scope: row.navScope,
    theme: row.theme,
    is_admin: row.isAdmin,
    is_kiosk: row.isKiosk,
    system_account: row.systemAccount,
    password_hash: row.passwordHash,
    email: row.email,
    login_enabled: row.loginEnabled,
    failed_attempts: row.failedAttempts,
    locked: row.locked,
    must_change_password: row.mustChangePassword,
  };
}

async function isOperatorEmail(db: DbClient, email: string): Promise<boolean> {
  const operator = await db
    .select({ id: instanceOperators.id })
    .from(instanceOperators)
    .where(eq(instanceOperators.username, email))
    .get();
  return !!operator;
}

async function findUserById(db: DbClient, id: number): Promise<typeof users.$inferSelect | null> {
  const row = await db.select().from(users).where(eq(users.id, id)).get();
  return row ?? null;
}

async function assertEligible(
  db: DbClient,
  user: typeof users.$inferSelect,
  impersonating = false
): Promise<void> {
  const clan = await db
    .select({ deletedAt: clans.deletedAt, anonymizedAt: clans.anonymizedAt })
    .from(clans)
    .where(eq(clans.id, user.clanId))
    .get();
  const ineligible =
    !user.loginEnabled ||
    user.locked ||
    user.isKiosk ||
    user.systemAccount ||
    impersonating ||
    !user.email ||
    !clan ||
    !!clan.deletedAt ||
    !!clan.anonymizedAt ||
    (await isOperatorEmail(db, user.email));
  if (ineligible) throw forbidden("That account cannot use social sign-in");
}

async function linkedSignIn(
  db: DbClient,
  identity: ExternalIdentityRow,
  actor?: SocialActor | null
): Promise<SocialResolution> {
  if (actor?.impersonating) throw forbidden("Social sign-in is unavailable while impersonating");
  if (actor && identity.userId !== actor.id) {
    throw conflict("That provider is linked to another account");
  }
  const user = identity.userId ? await findUserById(db, identity.userId) : null;
  if (!user) throw forbidden("That account cannot use social sign-in");
  if (actor && user.clanId !== actor.clanId) {
    throw conflict("That provider belongs to another clan");
  }
  await assertEligible(db, user, !!actor?.impersonating);
  await touchIdentity(db, identity.id);
  return { outcome: "signed-in", user: toAuthUser(user), identity };
}

export async function resolveSocialIdentity(
  db: DbClient,
  identity: VerifiedSocialIdentity,
  actor: SocialActor | null = null
): Promise<SocialResolution> {
  const existing = await findIdentityBySubject(db, identity.provider, identity.subject);
  if (existing?.userId) return linkedSignIn(db, existing, actor);

  if (actor) {
    if (actor.impersonating) throw forbidden("Social linking is unavailable while impersonating");
    const user = await findUserById(db, actor.id);
    if (!user || user.clanId !== actor.clanId) throw forbidden("Not found");
    await assertEligible(db, user);
    const pending = await createOrRefreshPendingIdentity(db, identity);
    return { outcome: "explicit-link", identity: pending, actor };
  }

  if (await isOperatorEmail(db, identity.email)) {
    throw forbidden("That account cannot use social sign-in");
  }
  const matches = await db.select().from(users).where(eq(users.email, identity.email)).all();
  if (matches.length === 0) {
    const pending = await createOrRefreshPendingIdentity(db, identity);
    return { outcome: "pending-signup", identity: pending };
  }
  if (matches.length > 1) {
    throw conflict("That email matches more than one account");
  }
  await assertEligible(db, matches[0]);
  const pending = await createOrRefreshPendingIdentity(db, identity);
  const linked = await linkIdentityToUser(db, pending.id, matches[0].id, matches[0].clanId);
  await touchIdentity(db, linked.id);
  return { outcome: "signed-in", user: toAuthUser(matches[0]), identity: linked };
}

export function socialSessionData(user: Pick<AuthUserRow, "id" | "clan_id">): {
  userId: number;
  clanId: number;
} {
  return { userId: user.id, clanId: user.clan_id ?? 1 };
}

export async function activateSocialSignIn(
  db: DbClient,
  user: AuthUserRow
): Promise<AuthUserRow> {
  const clanId = user.clan_id ?? 1;
  await db
    .update(users)
    .set({ mustChangePassword: false, failedAttempts: 0 })
    .where(and(eq(users.id, user.id), eq(users.clanId, clanId)))
    .run();
  await activateOwnerOnFirstLogin(db, user);
  return {
    ...user,
    must_change_password: false,
    failed_attempts: 0,
  };
}
