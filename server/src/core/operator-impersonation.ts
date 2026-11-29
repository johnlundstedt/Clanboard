import { and, eq } from "drizzle-orm";
import { assertClanEnabled } from "./clan-status.js";
import type { DbClient } from "./db.js";
import {
  IMPERSONATION_TTL_MS,
  type ImpersonationPayload,
  type ImpersonationSessionData,
} from "./impersonation.js";
import { badRequest, notFound } from "./errors.js";
import { assertOperator, getOperatorById, requireOperatorInput } from "./operators.js";
import { auditEntries, clans, users } from "../schema.js";

type AuditValues = Record<string, unknown>;

async function writeAudit(
  db: DbClient,
  input: {
    clanId: number;
    operatorId: number;
    targetId: number;
    action: string;
    reason: string;
    oldValues: AuditValues;
    newValues: AuditValues;
    now: string;
  }
): Promise<void> {
  await db
    .insert(auditEntries)
    .values({
      clanId: input.clanId,
      actorType: "operator",
      actorId: input.operatorId,
      action: input.action,
      targetType: "user",
      targetId: input.targetId,
      reason: input.reason,
      oldValues: JSON.stringify(input.oldValues),
      newValues: JSON.stringify(input.newValues),
      createdAt: input.now,
    })
    .run();
}

interface StartInput {
  reason: unknown;
  userId?: unknown;
  now?: string;
}

interface EndInput {
  reason: unknown;
  now?: string;
}

function eligible(row: typeof users.$inferSelect | undefined): row is typeof users.$inferSelect {
  return (
    !!row &&
    !!row.isAdmin &&
    !row.isKiosk &&
    !row.systemAccount &&
    !row.mustChangePassword &&
    !!row.loginEnabled &&
    !!row.email &&
    !!row.passwordHash
  );
}

export async function startOperatorImpersonation(
  db: DbClient,
  clanId: number,
  operatorId: number,
  input: StartInput
): Promise<{
  session: ImpersonationSessionData;
  impersonation: ImpersonationPayload;
  clan: { id: number; name: string };
  user: { id: number; name: string };
}> {
  await assertOperator(db, operatorId);
  const reason = requireOperatorInput(input.reason);
  await assertClanEnabled(db, clanId);

  const admin = await db
    .select()
    .from(users)
    .where(and(eq(users.clanId, clanId), eq(users.isAdmin, true)))
    .orderBy(users.id)
    .all();
  const target =
    input.userId === undefined || input.userId === null || input.userId === ""
      ? admin.find(eligible)
      : admin.find((u) => u.id === Number(input.userId) && eligible(u));
  if (!target) throw notFound("No eligible clan admin is available for support access");

  const clan = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  if (!clan) throw notFound("Clan not found");
  const operator = await getOperatorById(db, operatorId);
  if (!operator) throw notFound("Operator not found");

  const createdAt = input.now ?? new Date().toISOString();
  const nowMs = Date.parse(createdAt);
  const exp = (Number.isFinite(nowMs) ? nowMs : Date.now()) + IMPERSONATION_TTL_MS;
  const session: ImpersonationSessionData = {
    id: crypto.randomUUID(),
    operatorId,
    clanId,
    userId: target.id,
    readOnly: true,
    exp,
  };
  const expiresAt = new Date(exp).toISOString();
  const impersonation: ImpersonationPayload = {
    active: true,
    read_only: true,
    session_id: session.id,
    operator_id: operatorId,
    operator_username: operator.username,
    clan_id: clanId,
    user_id: target.id,
    expires_at: expiresAt,
    message: `Operator support view as ${target.name} in ${clan.name} (read-only)`,
  };

  await writeAudit(db, {
    clanId,
    operatorId,
    targetId: target.id,
    action: "operator.impersonation_start",
    reason,
    oldValues: {},
    newValues: {
      session_id: session.id,
      read_only: true,
      expires_at: expiresAt,
      user_id: target.id,
      clan_id: clanId,
    },
    now: createdAt,
  });

  return {
    session,
    impersonation,
    clan: { id: clan.id, name: clan.name },
    user: { id: target.id, name: target.name },
  };
}

export async function endOperatorImpersonation(
  db: DbClient,
  operatorId: number,
  session: ImpersonationSessionData,
  input: EndInput
): Promise<void> {
  await assertOperator(db, operatorId);
  if (session.operatorId !== operatorId) {
    throw badRequest("This support session belongs to another operator");
  }
  const reason = requireOperatorInput(input.reason);
  const now = input.now ?? new Date().toISOString();
  await writeAudit(db, {
    clanId: session.clanId,
    operatorId,
    targetId: session.userId,
    action: "operator.impersonation_end",
    reason,
    oldValues: { session_id: session.id, expires_at: new Date(session.exp).toISOString() },
    newValues: { session_id: session.id, ended_at: now },
    now,
  });
}
