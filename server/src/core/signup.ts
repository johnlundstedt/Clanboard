import { and, eq, sql } from "drizzle-orm";
import { hashPassword, publicUser, validateNewPassword, type PublicUser, type AuthUserRow } from "./auth.js";
import { assertSlugAvailable, validateSlug } from "./clans.js";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, HttpError, notFound } from "./errors.js";
import { getPricingConfig } from "./pricing.js";
import { hashToken, isExpired, randomToken } from "./tokens.js";
import { billingIdentities, clans, users } from "../schema.js";
import { assertContentAllowed } from "./moderation.js";

export interface SignupInput {
  clan_name?: unknown;
  slug?: unknown;
  billing_email?: unknown;
  admin_name?: unknown;
  password?: unknown;
}

export interface SignupResult {
  clan: { id: number; slug: string; name: string };
  billing: { id: number; email: string; clanId: number };
  admin: PublicUser;
}

interface SignupValues {
  slug: string;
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
  if (typeof value !== "string") throw badRequest("Billing email is required");
  const email = value.trim().toLowerCase();
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw badRequest("Invalid billing email");
  }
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
    slug: validateSlug(body.slug),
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

function toPublicAdmin(row: Record<string, unknown>): PublicUser {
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
  const admin = publicUser(authRow);
  if (!admin) throw new HttpError(500, "Signup did not create an admin");
  return admin;
}

async function loadResult(db: DbClient, values: SignupValues): Promise<SignupResult> {
  const clan = await db.select().from(clans).where(eq(clans.slug, values.slug)).get();
  const billing = await db
    .select()
    .from(billingIdentities)
    .where(eq(billingIdentities.email, values.email))
    .get();
  const adminRow = await db
    .select()
    .from(users)
    .where(and(eq(users.clanId, clan!.id), eq(users.email, values.email)))
    .get();
  return {
    clan: { id: clan!.id, slug: clan!.slug, name: clan!.name },
    billing: { id: billing!.id, email: billing!.email, clanId: billing!.clanId },
    admin: toPublicAdmin(adminRow as unknown as Record<string, unknown>),
  };
}

function insertWithReturning(db: DbClient, values: SignupValues): SignupResult {
  const sync = db as any;
  const clan = sync
    .insert(clans)
    .values({
      slug: values.slug,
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
    .values({ email: values.email, clanId: clan.id })
    .returning()
    .get();
  const admin = sync
    .insert(users)
    .values({
      clanId: clan.id,
      name: values.adminName,
      email: values.email,
      passwordHash: values.passwordHash,
      isAdmin: true,
      loginEnabled: true,
      mustChangePassword: false,
    })
    .returning()
    .get();
  return {
    clan: { id: clan.id, slug: clan.slug, name: clan.name },
    billing: { id: billing.id, email: billing.email, clanId: billing.clanId },
    admin: toPublicAdmin(admin),
  };
}

async function insertWithBatch(db: BatchClient, values: SignupValues): Promise<SignupResult> {
  const clanId = sql`(SELECT id FROM ${clans} WHERE ${clans.slug} = ${values.slug})`;
  await db.batch([
    db.insert(clans).values({
      slug: values.slug,
      name: values.clanName,
      operationalStatus: "active",
      billingStatus: "trialing",
      currency: values.currency,
      priceMonthly: values.priceMonthly,
      priceYearly: values.priceYearly,
    }),
    db.insert(billingIdentities).values({ email: values.email, clanId }),
    db.insert(users).values({
      clanId,
      name: values.adminName,
      email: values.email,
      passwordHash: values.passwordHash,
      isAdmin: true,
      loginEnabled: true,
      mustChangePassword: false,
    }),
  ]);
  return loadResult(db, values);
}

export async function signupClan(db: DbClient, body: SignupInput): Promise<SignupResult> {
  const validated = await validateSignup(db, body);
  const slug = await assertSlugAvailable(db, validated.slug);
  await assertTrialEligible(db, validated.email);
  const pricing = await getPricingConfig(db);
  const values: SignupValues = {
    slug,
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
    transaction?: (fn: (tx: DbClient) => SignupResult) => SignupResult;
  };
  if (!transactional.transaction) throw new HttpError(500, "Signup transactions are unavailable");
  return transactional.transaction((tx) => insertWithReturning(tx, values));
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
