import { and, eq, sql } from "drizzle-orm";
import { generateTemporaryPassword, hashPassword, publicUser, type PublicUser } from "./auth.js";
import { roleSeedData } from "./admin.js";
import { normalizeEmail } from "./email-address.js";
import { getConfig } from "./config.js";
import { DEFAULT_MODULE_NAMES, type DbClient } from "./db.js";
import { badRequest, HttpError } from "./errors.js";
import { getPricingConfig } from "./pricing.js";
import {
  billingIdentities,
  clans,
  membersRoles,
  modules,
  roleModules,
  users,
} from "../schema.js";
import { assertContentAllowed } from "./moderation.js";

export interface SignupInput {
  clan_name?: unknown;
  billing_email?: unknown;
  admin_name?: unknown;
}

export interface SignupResult {
  clan: { id: number; name: string };
  billing: { id: number; email: string; clanId: number };
  admin: PublicUser;
  temporaryPassword: string;
}

interface SignupValues {
  clanName: string;
  email: string;
  adminName: string;
  temporaryPassword: string;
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

  return {
    clanName: body.clan_name.trim().slice(0, 80),
    email: normalizeBillingEmail(body.billing_email),
    adminName: body.admin_name.trim().slice(0, 80),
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
    temporaryPassword: values.temporaryPassword,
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
      mustChangePassword: true,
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
  for (const role of roleSeedData()) {
    const inserted = sync
      .insert(membersRoles)
      .values({ clanId: clan.id, name: role.name })
      .returning()
      .get();
    for (const module of role.modules) {
      sync
        .insert(roleModules)
        .values({
          clanId: clan.id,
          roleId: inserted.id,
          name: module.name,
          enabled: module.enabled,
          caps: module.caps,
        })
        .onConflictDoNothing()
        .run();
    }
  }
}

async function insertWithBatch(db: BatchClient, values: SignupValues): Promise<SignupResult> {
  const clanId = sql`(SELECT id FROM ${clans} ORDER BY id DESC LIMIT 1)`;
  const billingClanId = sql`(SELECT clan_id FROM ${billingIdentities} WHERE ${billingIdentities.email} = ${values.email})`;
  const roleQueries = roleSeedData().flatMap((role) => {
    const roleId = sql`(SELECT id FROM ${membersRoles} WHERE ${membersRoles.clanId} = ${clanId} AND ${membersRoles.name} = ${role.name})`;
    return [
      db.insert(membersRoles).values({ clanId, name: role.name }).onConflictDoNothing(),
      ...role.modules.map((module) =>
        db
          .insert(roleModules)
          .values({
            clanId,
            roleId,
            name: module.name,
            enabled: module.enabled,
            caps: module.caps,
          })
          .onConflictDoNothing()
      ),
    ];
  });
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
      mustChangePassword: true,
    }),
    db
      .insert(modules)
      .values(
        DEFAULT_MODULE_NAMES.map((name) => ({ clanId, name, enabled: true }))
      )
      .onConflictDoNothing(),
    ...roleQueries,
  ]);
  return loadResult(db, values);
}

export async function signupClan(db: DbClient, body: SignupInput): Promise<SignupResult> {
  const validated = await validateSignup(db, body);
  await assertTrialEligible(db, validated.email);
  await assertOwnerEmailAvailable(db, validated.email);
  const pricing = await getPricingConfig(db);
  const temporaryPassword = generateTemporaryPassword();
  const values: SignupValues = {
    clanName: validated.clanName,
    email: validated.email,
    adminName: validated.adminName,
    temporaryPassword,
    passwordHash: hashPassword(temporaryPassword),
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
