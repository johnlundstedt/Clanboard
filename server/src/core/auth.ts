import { and, eq } from "drizzle-orm";
import bcrypt from "bcryptjs";
import { getClanAccess, readOnlyMessage, type BillingStatus, type OperationalStatus, type ReadOnlyReason } from "./clan-status.js";
import type { DbClient } from "./db.js";
import type { ImpersonationPayload } from "./impersonation.js";
import { getSetting } from "./db.js";
import { getConfig } from "./config.js";
import { billingIdentities, clans, modules, roleModules, users } from "../schema.js";
import { badRequest, notFound, unauthorized } from "./errors.js";
import { HttpError } from "./errors.js";
import { memberCapabilities, type LoggedInUser } from "./caps.js";
import { memberModuleOverrides } from "./members.js";
import { normalizeEmail } from "./email-address.js";
import { normalizeSpeechRate } from "./speech.js";
import { getClanOwner } from "./ownership.js";

const SALT_ROUNDS = 10;

// Password attempt limit for login-managed accounts before they lock.
export const MAX_FAILED_ATTEMPTS = 3;

// A full users row as the adapter/session layer hands back (snake_case keys).
export interface AuthUserRow {
  id: number;
  clan_id?: number | null;
  name: string;
  photo_url?: string | null;
  birthday?: string | null;
  gender?: string | null;
  role_id?: number | null;
  nav_scope?: string;
  theme?: string;
  is_admin?: boolean | number;
  is_kiosk?: boolean | number;
  system_account?: boolean | number;
  password_hash?: string | null;
  email?: string | null;
  login_enabled?: boolean | number;
  failed_attempts?: number;
  locked?: boolean | number;
  must_change_password?: boolean | number;
}

export interface PublicUser {
  id: number;
  name: string;
  photo_url: string | null;
  birthday: string | null;
  gender: string | null;
  role_id: number | null;
  nav_scope: string;
  theme: string;
  is_admin: boolean;
  is_kiosk: boolean;
  system_account: boolean;
  email: string | null;
  login_enabled: boolean;
  failed_attempts: number;
  locked: boolean;
  must_change_password: boolean;
}

// The themes a member can pick. Anything unrecognized (an older row written
// before the column existed, or a hand-edited value) falls back to "system" so
// the client always gets a theme it knows how to render.
export const THEMES = ["system", "light", "dark"] as const;

export function normalizeTheme(value: unknown): string {
  return THEMES.includes(value as (typeof THEMES)[number]) ? String(value) : "system";
}

// Public, navigable view of a user (no password_hash, no created_at).
export function publicUser(u: AuthUserRow | null | undefined): PublicUser | null {
  if (!u) return null;
  return {
    id: u.id,
    name: u.name,
    photo_url: u.photo_url ?? null,
    birthday: u.birthday ?? null,
    gender: u.gender ?? null,
    role_id: u.role_id ?? null,
    nav_scope: u.nav_scope ?? "all",
    theme: normalizeTheme(u.theme),
    is_admin: !!u.is_admin,
    is_kiosk: !!u.is_kiosk,
    system_account: !!u.system_account,
    email: u.email ?? null,
    login_enabled: !!u.login_enabled,
    failed_attempts: u.failed_attempts ?? 0,
    locked: !!u.locked,
    must_change_password: !!u.must_change_password,
  };
}

export function hashPassword(password: string): string {
  return bcrypt.hashSync(password, SALT_ROUNDS);
}

export function verifyPassword(password: string, hash: string | null): boolean {
  if (!hash) return false;
  return bcrypt.compareSync(password, hash);
}

// Character pools (visually unambiguous) for generated temporary passwords. A
// temp password must satisfy the same policy as a user-chosen one so the
// forced-change screen never hits its own validation.
const PASSWORD_POOLS = {
  upper: "ABCDEFGHJKLMNPQRSTUVWXYZ",
  lower: "abcdefghijkmnopqrstuvwxyz",
  digit: "23456789",
  symbol: "!@#$%^&*-_=+?",
};

export function generateTemporaryPassword(length = 12): string {
  const union = (Object.keys(PASSWORD_POOLS) as Array<keyof typeof PASSWORD_POOLS>)
    .map((k) => PASSWORD_POOLS[k])
    .join("");
  const bytes = new Uint8Array(length + 8);
  crypto.getRandomValues(bytes);
  const chars = Array.from(bytes, (b) => union[b % union.length]);
  // Guarantee one of each class so the password is policy-compliant.
  for (let i = 0; i < Object.keys(PASSWORD_POOLS).length; i += 1) {
    chars[i] = PASSWORD_POOLS[Object.keys(PASSWORD_POOLS)[i] as keyof typeof PASSWORD_POOLS][
      bytes[length + i] % PASSWORD_POOLS[Object.keys(PASSWORD_POOLS)[i] as keyof typeof PASSWORD_POOLS].length
    ];
  }
  return chars.join("");
}

// Enforce the member password policy: at least 8 chars with upper, lower, and
// a symbol. Returns null when valid, otherwise a human-readable message.
export function validateNewPassword(pw: string | undefined): string | null {
  if (!pw || pw.length < 8) return "Password must be at least 8 characters";
  if (!/[A-Z]/.test(pw)) return "Password must include an uppercase letter";
  if (!/[a-z]/.test(pw)) return "Password must include a lowercase letter";
  if (!/[^A-Za-z0-9]/.test(pw)) return "Password must include a symbol";
  return null;
}

// Set a user's password from a plaintext value, controlling whether the next
// sign-in forces a change. Also clears lockout state (identity-confirmed
// recovery, or acting from the admin panel).
export async function resetPassword(
  db: DbClient,
  userId: number,
  password: string,
  mustChange = true,
  clanId = 1
): Promise<void> {
  await db
    .update(users)
    .set({
      passwordHash: hashPassword(password),
      mustChangePassword: mustChange,
      failedAttempts: 0,
      locked: false,
    })
    .where(and(eq(users.id, userId), eq(users.clanId, clanId)))
    .run();
}

export async function findLoginUser(
  db: DbClient,
  emailAddress: unknown
): Promise<{ id: number; clan_id: number; email: string } | null> {
  const email = normalizeEmail(emailAddress);
  if (!email) return null;
  const user = await db.select().from(users).where(eq(users.email, email)).get();
  if (!user || !user.email || !user.loginEnabled || !user.passwordHash) return null;
  return { id: user.id, clan_id: user.clanId, email: user.email };
}

export async function verifyCredentials(
  db: DbClient,
  emailAddress: unknown,
  password: string | undefined
): Promise<AuthUserRow> {
  if (!emailAddress || !password) throw badRequest("email and password are required");
  const email = normalizeEmail(emailAddress);
  if (!email) throw unauthorized("Invalid credentials");
  const user = await db.select().from(users).where(eq(users.email, email)).get();
  const loginCapable = !!user && !!user.email && !!user.loginEnabled && !!user.passwordHash;
  if (!user || !loginCapable) throw unauthorized("Invalid credentials");

  const valid = verifyPassword(password, user.passwordHash ?? null);
  if (user.locked) {
    throw new HttpError(423, "Account is locked. Ask a parent to unlock it.");
  }
  if (!valid) {
    const attempts = (user.failedAttempts ?? 0) + 1;
    if (attempts >= MAX_FAILED_ATTEMPTS) {
      await db
        .update(users)
        .set({ failedAttempts: 0, locked: true })
        .where(eq(users.id, user.id))
        .run();
      throw new HttpError(
        423,
        "Too many failed attempts — account locked. Ask a parent to unlock it."
      );
    }
    await db
      .update(users)
      .set({ failedAttempts: attempts })
      .where(eq(users.id, user.id))
      .run();
    throw unauthorized("Invalid credentials");
  }

  await db
    .update(users)
    .set({ failedAttempts: 0 })
    .where(eq(users.id, user.id))
    .run();

  return {
    id: user.id,
    clan_id: user.clanId,
    name: user.name,
    photo_url: user.photoUrl,
    birthday: user.birthday,
    gender: user.gender,
    role_id: user.roleId,
    nav_scope: user.navScope,
    is_admin: user.isAdmin,
    is_kiosk: user.isKiosk,
    system_account: user.systemAccount,
    password_hash: user.passwordHash,
    email: user.email,
    login_enabled: user.loginEnabled,
    failed_attempts: user.failedAttempts,
    locked: user.locked,
    must_change_password: user.mustChangePassword,
  };
}

type BatchDbClient = DbClient & { batch: (queries: unknown[]) => Promise<unknown> };

function hasBatch(db: DbClient): db is BatchDbClient {
  return typeof (db as unknown as { batch?: unknown }).batch === "function";
}

export async function activateOwnerOnFirstLogin(
  db: DbClient,
  user: Pick<AuthUserRow, "email" | "clan_id" | "is_admin">
): Promise<void> {
  if (!user.is_admin) return;
  const email = normalizeEmail(user.email);
  if (!email) return;
  const clanId = user.clan_id ?? 1;
  const identity = await db
    .select({
      id: billingIdentities.id,
      verifiedAt: billingIdentities.verifiedAt,
      trialStartedAt: billingIdentities.trialStartedAt,
      trialEndsAt: billingIdentities.trialEndsAt,
    })
    .from(billingIdentities)
    .where(and(eq(billingIdentities.clanId, clanId), eq(billingIdentities.email, email)))
    .get();
  if (!identity || identity.verifiedAt) return;

  const verifiedAt = new Date().toISOString();
  const trialEndsAt = new Date(Date.now() + getConfig().trialDays * 24 * 60 * 60 * 1000).toISOString();
  const identityValues = {
    verifiedAt,
    trialStartedAt: identity.trialStartedAt ?? verifiedAt,
    trialEndsAt: identity.trialEndsAt ?? trialEndsAt,
  };
  const clanValues = {
    billingStatus: "trialing",
    billingStatusChangedAt: verifiedAt,
    updatedAt: verifiedAt,
  };

  if (hasBatch(db)) {
    await db.batch([
      db.update(billingIdentities).set(identityValues).where(eq(billingIdentities.id, identity.id)),
      db.update(clans).set(clanValues).where(eq(clans.id, clanId)),
    ]);
    return;
  }
  const transactional = db as DbClient & {
    transaction?: (fn: (tx: DbClient) => void) => void;
  };
  if (!transactional.transaction) throw new HttpError(500, "Activation transactions are unavailable");
  transactional.transaction((tx) => {
    tx.update(billingIdentities).set(identityValues).where(eq(billingIdentities.id, identity.id)).run();
    tx.update(clans).set(clanValues).where(eq(clans.id, clanId)).run();
  });
}

// Resolved module names a member can access. Precedence matches db.js exactly:
// global disabled always wins; dashboard locked on; admin only for admins;
// per-member override beats the role's grants, which beat global enabled; a
// member without a role inherits the global gate.
export async function memberEnabledModules(
  db: DbClient,
  user: Pick<AuthUserRow, "id" | "is_admin" | "role_id">,
  clanId = 1
): Promise<string[]> {
  const all = await db.select().from(modules).where(eq(modules.clanId, clanId)).all();
  const overrides = new Map(
    (await memberModuleOverrides(db, user.id, clanId)).map((o) => [o.name, o.enabled])
  );
  const isAdmin = !!user.is_admin;

  const enabled: string[] = [];
  for (const m of all) {
    if (!m.enabled) continue; // global gate always applies
    if (m.name === "dashboard") {
      enabled.push(m.name);
      continue; // locked landing view
    }
    if (m.name === "admin") {
      if (isAdmin) enabled.push(m.name);
      continue;
    }
    if (overrides.has(m.name)) {
      if (overrides.get(m.name)) enabled.push(m.name);
      continue;
    }
    if (user.role_id) {
      const grant = await db
        .select({ enabled: roleModules.enabled })
        .from(roleModules)
        .where(
          and(
            eq(roleModules.clanId, clanId),
            eq(roleModules.roleId, user.role_id),
            eq(roleModules.name, m.name)
          )
        )
        .get();
      if (grant?.enabled) enabled.push(m.name);
      continue;
    }
    enabled.push(m.name); // no role: inherit the global gate
  }
  return enabled;
}

export interface ClanStatusPayload {
  operational_status: OperationalStatus;
  billing_status: BillingStatus;
  status_reason: string | null;
  billing_email: string | null;
  verified: boolean;
  read_only: boolean;
  read_only_reason: ReadOnlyReason;
  trial_ends_at: string | null;
  trial_expired: boolean;
  message: string | null;
  upgrade_path: "verify_email" | "checkout" | "contact_support" | null;
}

export interface MePayload extends PublicUser {
  family_name: string;
  speech_rate: number;
  clan_id: number;
  clan_name: string;
  enabled_modules: string[];
  caps: Record<string, Record<string, boolean>>;
  clan_status: ClanStatusPayload;
  onboarding_required: boolean;
  impersonation?: ImpersonationPayload | null;
}

// The /me payload: public user plus household context.
// What a member may change about their OWN account. Deliberately narrower than
// the admin MemberBody: no role, no admin flag, no account type, no login
// fields. Anything outside this list in the request body is ignored rather than
// rejected, so the endpoint can't be used to probe for writable fields.
export interface OwnProfileBody {
  theme?: string;
  photo_url?: string | null;
}

export async function updateOwnProfile(
  db: DbClient,
  id: number,
  body: OwnProfileBody,
  clanId = 1
) {
  const where = and(eq(users.id, id), eq(users.clanId, clanId));
  const existing = await db.select().from(users).where(where).get();
  if (!existing) throw notFound("Not found");

  await db
    .update(users)
    .set({
      theme: body.theme !== undefined ? normalizeTheme(body.theme) : existing.theme,
      photoUrl:
        body.photo_url !== undefined ? body.photo_url || null : existing.photoUrl,
    })
    .where(where)
    .run();

  const updated = await db.select().from(users).where(where).get();
  if (!updated) throw notFound("Not found");
  return publicUser({
    id: updated.id,
    name: updated.name,
    photo_url: updated.photoUrl,
    birthday: updated.birthday,
    gender: updated.gender,
    role_id: updated.roleId,
    nav_scope: updated.navScope,
    theme: updated.theme,
    is_admin: updated.isAdmin,
    is_kiosk: updated.isKiosk,
    system_account: updated.systemAccount,
    password_hash: updated.passwordHash,
    email: updated.email,
    login_enabled: updated.loginEnabled,
    failed_attempts: updated.failedAttempts,
    locked: updated.locked,
    must_change_password: updated.mustChangePassword,
  });
}

export async function getMePayload(
  db: DbClient,
  user: AuthUserRow,
  clanId = 1,
  impersonation: ImpersonationPayload | null = null
): Promise<MePayload> {
  const [enabled_modules, caps, access, clan] = await Promise.all([
    memberEnabledModules(db, user, clanId),
    memberCapabilities(db, user as unknown as LoggedInUser, clanId),
    getClanAccess(db, clanId),
    db.select().from(clans).where(eq(clans.id, clanId)).get(),
  ]);
  const owner =
    !impersonation && !user.is_kiosk && !user.system_account && user.is_admin
      ? await getClanOwner(db, clanId)
      : null;
  const onboardingRequired = !!(
    clan &&
    !clan.onboardingCompletedAt &&
    owner &&
    owner.id === user.id
  );
  return {
    ...(publicUser(user) as PublicUser),
    family_name: (await getSetting(db, "family_name", clanId)) || "Clanboard",
    speech_rate: normalizeSpeechRate(await getSetting(db, "speech_rate", clanId)),
    clan_id: clan?.id || clanId,
    clan_name: clan?.name || "Clanboard",
    enabled_modules,
    caps,
    impersonation,
    clan_status: {
      operational_status: access.operationalStatus,
      billing_status: access.billingStatus,
      status_reason: access.statusReason,
      billing_email: access.billingEmail,
      verified: access.verified,
      read_only: access.readOnly,
      read_only_reason: access.readOnlyReason,
      trial_ends_at: access.trialEndsAt,
      trial_expired: access.trialExpired,
      message: access.readOnly ? readOnlyMessage(access) : null,
      upgrade_path:
        access.readOnlyReason === "unverified"
          ? "verify_email"
          : access.readOnlyReason === "trial_expired" ||
              access.readOnlyReason === "billing_status"
            ? "checkout"
        : access.readOnly
          ? "contact_support"
          : null,
    },
    onboarding_required: onboardingRequired,
  };
}