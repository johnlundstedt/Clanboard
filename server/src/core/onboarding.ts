import { and, eq } from "drizzle-orm";
import {
  badRequest,
  forbidden,
  HttpError,
  notFound,
  type HttpError as HttpErrorType,
} from "./errors.js";
import type { DbClient } from "./db.js";
import {
  generateTemporaryPassword,
  hashPassword,
} from "./auth.js";
import { normalizeEmail } from "./email-address.js";
import {
  emailConfigured,
  sendTemporaryPasswordEmail,
  sendWelcomeEmail,
} from "./email.js";
import { assertContentAllowed } from "./moderation.js";
import { getClanOwner } from "./ownership.js";
import { assertClanWritable } from "./clan-status.js";
import { createKioskDevice, type PairingCredential } from "./kiosk-devices.js";
import { clans, membersRoles, users } from "../schema.js";

export const ONBOARDING_ROLE_NAMES = ["Parent", "Older Kids", "Younger Kids"] as const;

export interface OnboardingMemberInput {
  name?: unknown;
  role?: unknown;
  birthday?: unknown;
  login_enabled?: unknown;
  email?: unknown;
}

export interface OnboardingCompleteInput {
  members?: unknown;
  wall_display?: unknown;
}

export interface OnboardingRowError {
  row: number;
  field: string;
  message: string;
}

export interface OnboardingEmailFailure {
  email: string;
  error: string;
}

export interface OnboardingResult {
  ok: true;
  onboarding_completed_at: string;
  members_created: number;
  email_failures: OnboardingEmailFailure[];
  wall_display:
    | {
        device: Awaited<ReturnType<typeof createKioskDevice>>["device"];
        credential: PairingCredential;
      }
    | null;
}

interface ValidatedMember {
  name: string;
  roleId: number;
  birthday: string | null;
  loginEnabled: boolean;
  email: string | null;
  passwordHash: string | null;
  password: string | null;
}

type BatchClient = DbClient & {
  batch: (queries: unknown[]) => Promise<unknown>;
};

function hasBatch(db: DbClient): db is BatchClient {
  return typeof (db as unknown as { batch?: unknown }).batch === "function";
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : "Delivery failed";
}

function validationError(errors: OnboardingRowError[]): HttpErrorType {
  return Object.assign(new HttpError(400, "Fix the highlighted members"), { errors });
}

async function assertOwner(db: DbClient, clanId: number, actorUserId: number): Promise<void> {
  const clan = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  if (!clan) throw notFound("Clan not found");
  if (clan.onboardingCompletedAt) throw badRequest("Onboarding is already complete");
  const actor = await db
    .select({ isKiosk: users.isKiosk, systemAccount: users.systemAccount })
    .from(users)
    .where(and(eq(users.id, actorUserId), eq(users.clanId, clanId)))
    .get();
  if (!actor || actor.isKiosk || actor.systemAccount) throw forbidden("Only the clan owner can complete onboarding");
  const owner = await getClanOwner(db, clanId);
  if (!owner || owner.id !== actorUserId) throw forbidden("Only the clan owner can complete onboarding");
  await assertClanWritable(db, clanId);
}

function normalizeWallDisplay(value: unknown): { label: string } | null {
  if (value === undefined || value === null) return null;
  if (!isRecord(value) || typeof value.label !== "string" || !value.label.trim()) {
    throw badRequest("Wall display needs a label");
  }
  return { label: value.label.trim() };
}

function normalizeBirthday(value: unknown): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw badRequest("Birthday must be YYYY-MM-DD", { field: "birthday" });
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw badRequest("Birthday must be YYYY-MM-DD", { field: "birthday" });
  }
  return value;
}

async function validateMembers(
  db: DbClient,
  clanId: number,
  ownerEmail: string,
  rows: unknown[]
): Promise<ValidatedMember[]> {
  const roleRows = await db
    .select({ id: membersRoles.id, name: membersRoles.name })
    .from(membersRoles)
    .where(eq(membersRoles.clanId, clanId))
    .all();
  const roles = new Map(roleRows.map((role) => [role.name, role.id]));
  const errors: OnboardingRowError[] = [];
  const validated: ValidatedMember[] = [];
  const seen = new Set<string>();

  for (const [index, value] of rows.entries()) {
    const row = isRecord(value) ? (value as OnboardingMemberInput) : {};
    const rowErrors: OnboardingRowError[] = [];
    const fail = (field: string, message: string) => {
      rowErrors.push({ row: index, field, message });
    };

    const name = typeof row.name === "string" ? row.name.trim() : "";
    if (!name) {
      fail("name", "Name is required");
    } else if (name.length > 80) {
      fail("name", "Name must be 80 characters or fewer");
    } else {
      try {
        await assertContentAllowed(db, clanId, name, "name");
      } catch (err) {
        fail("name", messageOf(err));
      }
    }

    const roleName = typeof row.role === "string" ? row.role.trim() : "";
    const roleId = roles.get(roleName);
    if (!(ONBOARDING_ROLE_NAMES as readonly string[]).includes(roleName) || !roleId) {
      fail("role", "Choose a seeded family role");
    }

    let birthday: string | null = null;
    try {
      birthday = normalizeBirthday(row.birthday);
    } catch (err) {
      fail("birthday", messageOf(err));
    }

    const loginEnabled = row.login_enabled === true;
    let email: string | null = null;
    let password: string | null = null;
    let passwordHash: string | null = null;

    if (loginEnabled) {
      email = normalizeEmail(row.email);
      if (!email) {
        fail("email", "A valid email is required for login");
      } else if (email === ownerEmail) {
        fail("email", "The owner's email cannot be reused");
      } else if (!seen.has(email)) {
        seen.add(email);
        if (!(await emailConfigured(db))) {
          fail("email", "Email sending is not configured");
        }
        const existing = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, email))
          .get();
        if (existing) fail("email", "That email is already registered");
      } else {
        fail("email", "That email is already used in this batch");
      }
      password = generateTemporaryPassword();
      passwordHash = hashPassword(password);
    } else if (row.email !== undefined && row.email !== null && String(row.email).trim()) {
      fail("email", "Remove the email for members without login");
    }

    if (rowErrors.length) {
      errors.push(...rowErrors);
      continue;
    }
    validated.push({
      name,
      roleId: roleId!,
      birthday,
      loginEnabled,
      email,
      password,
      passwordHash,
    });
  }

  if (errors.length) throw validationError(errors);
  return validated;
}

async function commitMembers(
  db: DbClient,
  clanId: number,
  members: ValidatedMember[],
  now: string
): Promise<void> {
  const values = members.map((member) => ({
    clanId,
    name: member.name,
    birthday: member.birthday,
    roleId: member.roleId,
    isAdmin: false,
    isKiosk: false,
    systemAccount: false,
    passwordHash: member.passwordHash,
    email: member.email,
    loginEnabled: member.loginEnabled,
    mustChangePassword: member.loginEnabled,
  }));
  const update = db
    .update(clans)
    .set({ onboardingCompletedAt: now, updatedAt: now })
    .where(eq(clans.id, clanId));

  if (hasBatch(db)) {
    await db.batch([...values.map((value) => db.insert(users).values(value)), update]);
    return;
  }
  const transactional = db as DbClient & {
    transaction?: (fn: (tx: DbClient) => void) => void;
  };
  if (!transactional.transaction) throw new HttpError(500, "Onboarding transactions are unavailable");
  transactional.transaction((tx) => {
    for (const value of values) tx.insert(users).values(value).run();
    tx.update(clans).set({ onboardingCompletedAt: now, updatedAt: now }).where(eq(clans.id, clanId)).run();
  });
}

export async function completeOnboarding(
  db: DbClient,
  body: OnboardingCompleteInput,
  clanId: number,
  actorUserId: number
): Promise<OnboardingResult> {
  await assertOwner(db, clanId, actorUserId);
  const wallDisplay = normalizeWallDisplay(body.wall_display);
  const owner = await getClanOwner(db, clanId);
  const ownerEmail = normalizeEmail(owner?.email) ?? "";
  const rows = Array.isArray(body.members) ? body.members : [];
  const members = await validateMembers(db, clanId, ownerEmail, rows);
  const now = new Date().toISOString();

  await commitMembers(db, clanId, members, now);

  let wallDisplayResult: OnboardingResult["wall_display"] = null;
  if (wallDisplay) {
    wallDisplayResult = await createKioskDevice(db, wallDisplay, clanId, actorUserId);
  }

  const emailFailures: OnboardingEmailFailure[] = [];
  for (const member of members) {
    if (!member.loginEnabled || !member.email || !member.password) continue;
    try {
      await sendWelcomeEmail(db, member.email);
      await sendTemporaryPasswordEmail(db, member.email, member.password, "welcome");
    } catch (err) {
      emailFailures.push({ email: member.email, error: messageOf(err) });
    }
  }

  return {
    ok: true,
    onboarding_completed_at: now,
    members_created: members.length,
    email_failures: emailFailures,
    wall_display: wallDisplayResult,
  };
}
