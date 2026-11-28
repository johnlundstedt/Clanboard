import { and, eq, isNull, sql } from "drizzle-orm";
import {
  hashPassword,
  publicUser,
  validateNewPassword,
  type AuthUserRow,
  type PublicUser,
} from "./auth.js";
import { resolveClanBySlug } from "./clans.js";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, forbidden, HttpError, notFound } from "./errors.js";
import { hashToken, isExpired, randomToken } from "./tokens.js";
import { clans, invitations, users } from "../schema.js";
import { assertContentAllowed } from "./moderation.js";

type BatchClient = DbClient & {
  batch: (queries: unknown[]) => Promise<unknown[]>;
};

function hasBatch(db: DbClient): db is BatchClient {
  return typeof (db as unknown as { batch?: unknown }).batch === "function";
}

function normalizeInviteEmail(value: unknown): string {
  if (typeof value !== "string") throw badRequest("Invite email is required");
  const email = value.trim().toLowerCase();
  if (!email || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badRequest("Enter a valid invite email");
  }
  return email;
}

function normalizeName(value: unknown): string {
  if (typeof value !== "string") throw badRequest("Name is required");
  const name = value.trim();
  if (!name || name.length > 100) throw badRequest("Enter a name between 1 and 100 characters");
  return name;
}

function normalizeToken(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw badRequest("Invitation token is required");
  return value.trim();
}

function normalizeRole(value: unknown): string {
  if (value === undefined || value === null || value === "") return "member";
  if (typeof value !== "string") throw badRequest("Invalid invite role");
  const role = value.trim().toLowerCase();
  if (!role || role.length > 50) throw badRequest("Invalid invite role");
  return role;
}

function toPublicUser(row: Record<string, unknown>): PublicUser {
  const authRow: AuthUserRow = {
    id: row.id as number,
    clan_id: (row.clanId as number | null) ?? null,
    name: row.name as string,
    photo_url: (row.photoUrl as string | null) ?? null,
    birthday: (row.birthday as string | null) ?? null,
    gender: (row.gender as string | null) ?? null,
    role_id: (row.roleId as number | null) ?? null,
    nav_scope: (row.navScope as string) ?? "all",
    theme: (row.theme as string) ?? "system",
    is_admin: (row.isAdmin as boolean | number) ?? false,
    is_kiosk: (row.isKiosk as boolean | number) ?? false,
    system_account: (row.systemAccount as boolean | number) ?? false,
    password_hash: null,
    email: (row.email as string | null) ?? null,
    login_enabled: (row.loginEnabled as boolean | number) ?? false,
    failed_attempts: (row.failedAttempts as number) ?? 0,
    locked: (row.locked as boolean | number) ?? false,
    must_change_password: (row.mustChangePassword as boolean | number) ?? false,
  };
  const user = publicUser(authRow);
  if (!user) throw new HttpError(500, "Invite did not create a user");
  return user;
}

export interface CreateInviteInput {
  email?: unknown;
  role?: unknown;
}

export interface InviteIssue {
  id: number;
  clanId: number;
  email: string;
  role: string;
  token: string;
  expiresAt: string;
}

export async function createInvite(
  db: DbClient,
  clanId: number,
  inviterId: number,
  input: CreateInviteInput
): Promise<InviteIssue> {
  const inviter = await db
    .select({ isAdmin: users.isAdmin })
    .from(users)
    .where(and(eq(users.id, inviterId), eq(users.clanId, clanId)))
    .get();
  if (!inviter?.isAdmin) throw forbidden("Only clan admins can invite members");

  const email = normalizeInviteEmail(input.email);
  const role = normalizeRole(input.role);
  const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).get();
  if (existing) throw new HttpError(409, "A member with that email already exists");

  const token = randomToken(24);
  const tokenHash = await hashToken(token);
  const ttlMs = getConfig().inviteTtlHours * 60 * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  const invite = await db
    .insert(invitations)
    .values({ clanId, email, role, tokenHash, invitedBy: inviterId, expiresAt })
    .returning()
    .get();
  return {
    id: invite.id,
    clanId,
    email,
    role,
    token,
    expiresAt,
  };
}

export interface AcceptInviteInput {
  token?: unknown;
  slug?: unknown;
  name?: unknown;
  password?: unknown;
}

export interface AcceptInviteResult {
  user: PublicUser;
  clan: { id: number; slug: string; name: string };
  email: string;
  acceptedAt: string;
}

async function loadAcceptance(
  db: DbClient,
  inviteId: number,
  clanId: number,
  email: string
): Promise<AcceptInviteResult> {
  const clan = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  const userRow = await db
    .select()
    .from(users)
    .where(and(eq(users.clanId, clanId), eq(users.email, email)))
    .get();
  const invite = await db.select().from(invitations).where(eq(invitations.id, inviteId)).get();
  return buildAcceptance(clan, userRow, invite, email);
}

function buildAcceptance(
  clan: typeof clans.$inferSelect | undefined,
  userRow: typeof users.$inferSelect | undefined,
  invite: typeof invitations.$inferSelect | undefined,
  email: string
): AcceptInviteResult {
  if (!clan || !userRow || !invite?.acceptedAt) {
    throw new HttpError(500, "Invitation acceptance did not persist");
  }
  return {
    user: toPublicUser(userRow as unknown as Record<string, unknown>),
    clan: { id: clan.id, slug: clan.slug, name: clan.name },
    email,
    acceptedAt: invite.acceptedAt,
  };
}

export async function acceptInvite(
  db: DbClient,
  input: AcceptInviteInput
): Promise<AcceptInviteResult> {
  const token = normalizeToken(input.token);
  const clan = await resolveClanBySlug(db, input.slug);
  if (!clan) throw notFound("Clan not found");

  const tokenHash = await hashToken(token);
  const invite = await db
    .select()
    .from(invitations)
    .where(eq(invitations.tokenHash, tokenHash))
    .get();
  if (!invite || invite.acceptedAt || isExpired(invite.expiresAt)) {
    throw badRequest("Invitation is invalid or expired");
  }
  if (invite.clanId !== clan.id) throw forbidden("Invitation is not valid for this clan");

  const name = normalizeName(input.name);
  await assertContentAllowed(db, invite.clanId, name, "name");
  const passwordInput = typeof input.password === "string" ? input.password : undefined;
  const passwordError = validateNewPassword(passwordInput);
  if (passwordError) throw badRequest(passwordError);
  const password = passwordInput as string;
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, invite.email))
    .get();
  if (existing) throw new HttpError(409, "A member with that email already exists");

  const passwordHash = await hashPassword(password);
  const acceptedAt = new Date().toISOString();
  const userValues = {
    clanId: invite.clanId,
    name,
    email: invite.email,
    passwordHash,
    isAdmin: false,
    loginEnabled: true,
    mustChangePassword: false,
  };

  if (hasBatch(db)) {
    const clanIdExpr = sql`(SELECT ${invitations.clanId} FROM ${invitations} WHERE ${invitations.id} = ${invite.id} AND ${invitations.acceptedAt} IS NULL)`;
    const results = await db.batch([
      db.insert(users).values({ ...userValues, clanId: clanIdExpr }),
      db
        .update(invitations)
        .set({ acceptedAt })
        .where(and(eq(invitations.id, invite.id), isNull(invitations.acceptedAt))),
    ]);
    const changes = (results[1] as { meta?: { changes?: number } } | undefined)?.meta?.changes;
    if (changes === 0) throw badRequest("Invitation is invalid or expired");
    return loadAcceptance(db, invite.id, invite.clanId, invite.email);
  }

  const sync = db as any;
  return sync.transaction((tx: any) => {
    const updated = tx
      .update(invitations)
      .set({ acceptedAt })
      .where(and(eq(invitations.id, invite.id), isNull(invitations.acceptedAt)))
      .run();
    if (updated.changes !== 1) throw badRequest("Invitation is invalid or expired");
    tx.insert(users).values(userValues).run();
    const clanRow = tx.select().from(clans).where(eq(clans.id, invite.clanId)).get();
    const userRow = tx
      .select()
      .from(users)
      .where(and(eq(users.clanId, invite.clanId), eq(users.email, invite.email)))
      .get();
    const inviteRow = tx.select().from(invitations).where(eq(invitations.id, invite.id)).get();
    return buildAcceptance(clanRow, userRow, inviteRow, invite.email);
  });
}
