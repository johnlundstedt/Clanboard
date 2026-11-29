import { and, eq, sql } from "drizzle-orm";
import { hashPassword, publicUser, validateNewPassword, type PublicUser } from "./auth.js";
import { normalizeEmail } from "./email-address.js";
import { getConfig } from "./config.js";
import { DEFAULT_MODULE_NAMES, type DbClient } from "./db.js";
import { badRequest, HttpError, notFound } from "./errors.js";
import { getPricingConfig } from "./pricing.js";
import { hashToken, isExpired, randomToken } from "./tokens.js";
import { billingIdentities, clans, modules, users } from "../schema.js";
import { assertContentAllowed } from "./moderation.js";

export interface SignupInput {
  clan_name?: unknown;
  billing_email?: unknown;
  admin_name?: unknown;
  password?: unknown;
}

export interface SignupResult {
  clan: { id: number; name: string };
  billing: { id: number; email: string; clanId: number };
  admin: PublicUser;
}

interface SignupValues {
  clanName: string;
  email: string;
  adminName: string;
  passwordHash: string;
  currency: string;
  priceMonthly: number;
  priceYearly: number;
}

type BatchClient = DbClient & {
  batch: (queries: unknown[]) => Promise<unknown>;
};

function hasBatch(db: DbClient): db is BatchClient {
  return typeof (db as unknown as { batch?: unknown }).batch === "function";
}

export function normalizeBillingEmail(value: unknown): string {
  const email = normalizeEmail(value);
  if (!email) throw badRequest("Invalid billing email");
  return email;
}

async function validateSignup(db: DbClient, body: SignupInput) {
  if (typeof body.clan_name !== "string" || !body.clan_name.trim()) {
    throw badRequest("Clan name is required");
  }
  if (typeof body.admin_name !== "string" || !body.admin_name.trim()) {
    throw badRequest("Admin name is required");
  }
  await assertContentAllowed(db, 0, body.clan_name, "clan_name");
  await assertContentAllowed(db, 0, body.admin_name, "admin_name");
  const passwordError = validateNewPassword(
    typeof body.password === "string" ? body.password : undefined
  );
  if (passwordError) throw badRequest(passwordError);

  return {
    clanName: body.clan_name.trim().slice(0, 80),
    email: normalizeBillingEmail(body.billing_email),
    adminName: body.admin_name.trim().slice(0, 80),
    password: body.password as string,
    db,
  };
}

export class TrialAlreadyUsedError extends HttpError {
  readonly upgrade_path = "checkout";

  constructor() {
    super(402, "This billing email has already used its free trial. Continue with a paid plan.");
  }
}

async function assertTrialEligible(db: DbClient, email: string) {
  const existing = await db
    .select({
      verifiedAt: billingIdentities.verifiedAt,
      trialStartedAt: billingIdentities.trialStartedAt,
      trialEndsAt: billingIdentities.trialEndsAt,
    })
    .from(billingIdentities)
    .where(eq(billingIdentities.email, email))
    .get();
  if (!existing) return;
  if (existing.verifiedAt || existing.trialStartedAt || existing.trialEndsAt) {
    throw new TrialAlreadyUsedError();
  }
  throw new HttpError(409, "That billing email is already registered");
}

async function assertOwnerEmailAvailable(db: DbClient, email: string) {
  const existing = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, email))
    .get();
  if (existing) throw new HttpError(409, "That email is already registered");
}

async function loadResult(db: DbClient, values: SignupValues): Promise<SignupResult> {
  const row = await db
    .select({
      clanId: clans.id,
      clanName: clans.name,
      billingId: billingIdentities.id,
      billingEmail: billingIdentities.email,
      billingClanId: billingIdentities.clanId,
      adminId: users.id,
      adminClanId: users.clanId,
      adminName: users.name,
      adminPhotoUrl: users.photoUrl,
      adminBirthday: users.birthday,
      adminGender: users.gender,
      adminRoleId: users.roleId,
      adminNavScope: users.navScope,
      adminTheme: users.theme,
      adminIsAdmin: users.isAdmin,
      adminIsKiosk: users.isKiosk,
      adminSystemAccount: users.systemAccount,
      adminPasswordHash: users.passwordHash,
      adminEmail: users.email,
      adminLoginEnabled: users.loginEnabled,
      adminFailedAttempts: users.failedAttempts,
      adminLocked: users.locked,
      adminMustChangePassword: users.mustChangePassword,
    })
    .from(billingIdentities)
    .innerJoin(clans, eq(clans.id, billingIdentities.clanId))
    .innerJoin(users, eq(users.clanId, clans.id))
    .where(and(eq(billingIdentities.email, values.email), eq(users.email, values.email)))
    .get();
  if (!row) throw new HttpError(500, "Signup did not persist a complete clan");
  const admin = publicUser({
    id: row.adminId,
    clan_id: row.adminClanId,
    name: row.adminName,
    photo_url: row.adminPhotoUrl,
    birthday: row.adminBirthday,
    gender: row.adminGender,
    role_id: row.adminRoleId,
    nav_scope: row.adminNavScope,
    theme: row.adminTheme,
    is_admin: row.adminIsAdmin,
    is_kiosk: row.adminIsKiosk,
    system_account: row.adminSystemAccount,
    password_hash: row.adminPasswordHash,
    email: row.adminEmail,
    login_enabled: row.adminLoginEnabled,
    failed_attempts: row.adminFailedAttempts,
    locked: row.adminLocked,
    must_change_password: row.adminMustChangePassword,
  });
  if (!admin) throw new HttpError(500, "Signup did not create an admin");
  return {
    clan: { id: row.clanId, name: row.clanName },
    billing: { id: row.billingId, email: row.billingEmail, clanId: row.billingClanId },
    admin,
  };
}

function insertWithReturning(db: DbClient, values: SignupValues): void {
  const sync = db as any;
  const clan = sync
    .insert(clans)
    .values({
      name: values.clanName,
      operationalStatus: "active",
      billingStatus: "trialing",
      currency: values.currency,
      priceMonthly: values.priceMonthly,
      priceYearly: values.priceYearly,
    })
    .returning()
    .get();
  const billing = sync
    .insert(billingIdentities)
    .values({
      email: values.email,
      clanId: sql`(SELECT id FROM ${clans} ORDER BY id DESC LIMIT 1)`,
    })
    .returning()
    .get();
  sync
    .insert(users)
    .values({
      clanId: billing.clanId,
      name: values.adminName,
      email: values.email,
      passwordHash: values.passwordHash,
      isAdmin: true,
      loginEnabled: true,
      mustChangePassword: false,
    })
    .returning()
    .get();
  sync
    .insert(modules)
    .values(
      DEFAULT_MODULE_NAMES.map((name) => ({ clanId: clan.id, name, enabled: true }))
    )
    .onConflictDoNothing()
    .run();
}

async function insertWithBatch(db: BatchClient, values: SignupValues): Promise<SignupResult> {
  const clanId = sql`(SELECT id FROM ${clans} ORDER BY id DESC LIMIT 1)`;
  const billingClanId = sql`(SELECT clan_id FROM ${billingIdentities} WHERE ${billingIdentities.email} = ${values.email})`;
  await db.batch([
    db.insert(clans).values({
      name: values.clanName,
      operationalStatus: "active",
      billingStatus: "trialing",
      currency: values.currency,
      priceMonthly: values.priceMonthly,
      priceYearly: values.priceYearly,
    }),
    db.insert(billingIdentities).values({ email: values.email, clanId }),
    db.insert(users).values({
      clanId: billingClanId,
      name: values.adminName,
      email: values.email,
      passwordHash: values.passwordHash,
      isAdmin: true,
      loginEnabled: true,
      mustChangePassword: false,
    }),
    db
      .insert(modules)
      .values(
        DEFAULT_MODULE_NAMES.map((name) => ({ clanId, name, enabled: true }))
      )
      .onConflictDoNothing(),
  ]);
  return loadResult(db, values);
}

export async function signupClan(db: DbClient, body: SignupInput): Promise<SignupResult> {
  const validated = await validateSignup(db, body);
  await assertTrialEligible(db, validated.email);
  await assertOwnerEmailAvailable(db, validated.email);
  const pricing = await getPricingConfig(db);
  const values: SignupValues = {
    clanName: validated.clanName,
    email: validated.email,
    adminName: validated.adminName,
    passwordHash: hashPassword(validated.password),
    currency: pricing.currency,
    priceMonthly: pricing.monthly,
    priceYearly: pricing.yearly,
  };

  if (hasBatch(db)) return insertWithBatch(db, values);

  const transactional = db as DbClient & {
    transaction?: (fn: (tx: DbClient) => void) => void;
  };
  if (!transactional.transaction) throw new HttpError(500, "Signup transactions are unavailable");
  transactional.transaction((tx) => insertWithReturning(tx, values));
  return loadResult(db, values);
}

const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

export interface VerificationIssue {
  email: string;
  token: string;
  expiresAt: string;
}

export async function issueVerification(
  db: DbClient,
  emailInput: unknown
): Promise<VerificationIssue> {
  const email = normalizeBillingEmail(emailInput);
  const identity = await db
    .select()
    .from(billingIdentities)
    .where(eq(billingIdentities.email, email))
    .get();
  if (!identity) throw notFound("Billing email not found");
  if (identity.verifiedAt) throw badRequest("Billing email is already verified");

  const token = randomToken();
  const tokenHash = await hashToken(token);
  const expiresAt = new Date(Date.now() + VERIFICATION_TTL_MS).toISOString();
  await db
    .update(billingIdentities)
    .set({ verificationTokenHash: tokenHash, verificationExpiresAt: expiresAt })
    .where(eq(billingIdentities.id, identity.id))
    .run();
  return { email, token, expiresAt };
}

export interface VerificationResult {
  clanId: number;
  email: string;
  verifiedAt: string;
  trialEndsAt: string;
}

async function applyVerification(
  db: DbClient,
  identityId: number,
  clanId: number,
  verifiedAt: string,
  trialEndsAt: string
): Promise<void> {
  const values = {
    verifiedAt,
    verificationTokenHash: null,
    verificationExpiresAt: null,
    trialStartedAt: verifiedAt,
    trialEndsAt,
  };
  if (hasBatch(db)) {
    await db.batch([
      db.update(billingIdentities).set(values).where(eq(billingIdentities.id, identityId)),
      db
        .update(clans)
        .set({ billingStatus: "trialing", billingStatusChangedAt: verifiedAt, updatedAt: verifiedAt })
        .where(eq(clans.id, clanId)),
    ]);
    return;
  }
  const sync = db as any;
  sync.transaction((tx: any) => {
    tx.update(billingIdentities).set(values).where(eq(billingIdentities.id, identityId)).run();
    tx
      .update(clans)
      .set({ billingStatus: "trialing", billingStatusChangedAt: verifiedAt, updatedAt: verifiedAt })
      .where(eq(clans.id, clanId))
      .run();
  });
}

export async function verifyEmail(
  db: DbClient,
  tokenInput: unknown
): Promise<VerificationResult> {
  if (typeof tokenInput !== "string" || !tokenInput.trim()) {
    throw badRequest("Verification token is required");
  }
  const tokenHash = await hashToken(tokenInput.trim());
  const identity = await db
    .select()
    .from(billingIdentities)
    .where(eq(billingIdentities.verificationTokenHash, tokenHash))
    .get();
  if (!identity || identity.verifiedAt || isExpired(identity.verificationExpiresAt)) {
    throw badRequest("Verification link is invalid or expired");
  }

  const verifiedAt = new Date().toISOString();
  const trialEndsAt = new Date(Date.now() + getConfig().trialDays * 24 * 60 * 60 * 1000).toISOString();
  await applyVerification(db, identity.id, identity.clanId, verifiedAt, trialEndsAt);
  return { clanId: identity.clanId, email: identity.email, verifiedAt, trialEndsAt };
}
