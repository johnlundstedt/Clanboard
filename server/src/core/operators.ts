import { eq } from "drizzle-orm";
import { hashPassword, verifyPassword } from "./auth.js";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { badRequest, forbidden } from "./errors.js";
import { instanceOperators } from "../schema.js";

export interface OperatorIdentity {
  id: number;
  username: string;
}

export async function ensureOperatorBootstrap(db: DbClient): Promise<void> {
  const { username, secret } = getConfig().operator;
  if (!username || !secret) return;
  const existing = await db
    .select({ id: instanceOperators.id })
    .from(instanceOperators)
    .where(eq(instanceOperators.username, username))
    .get();
  if (existing) return;
  await db
    .insert(instanceOperators)
    .values({ username, passwordHash: hashPassword(secret) })
    .run();
}

export async function verifyOperatorCredentials(
  db: DbClient,
  username: unknown,
  password: unknown
): Promise<OperatorIdentity | null> {
  const normalized = typeof username === "string" ? username.trim().toLowerCase() : "";
  const secret = typeof password === "string" ? password : "";
  if (!normalized || !secret) return null;
  const operator = await db
    .select()
    .from(instanceOperators)
    .where(eq(instanceOperators.username, normalized))
    .get();
  if (!operator || !verifyPassword(secret, operator.passwordHash)) return null;
  return { id: operator.id, username: operator.username };
}

export async function assertOperator(db: DbClient, operatorId: number): Promise<void> {
  if (!Number.isInteger(operatorId) || operatorId <= 0) {
    throw forbidden("Only instance operators can perform this action");
  }
  const operator = await db
    .select({ id: instanceOperators.id })
    .from(instanceOperators)
    .where(eq(instanceOperators.id, operatorId))
    .get();
  if (!operator) throw forbidden("Only instance operators can perform this action");
}

export async function getOperatorById(
  db: DbClient,
  operatorId: number
): Promise<OperatorIdentity | null> {
  if (!Number.isInteger(operatorId) || operatorId <= 0) return null;
  const operator = await db
    .select({ id: instanceOperators.id, username: instanceOperators.username })
    .from(instanceOperators)
    .where(eq(instanceOperators.id, operatorId))
    .get();
  return operator ?? null;
}

export function requireOperatorInput(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw badRequest("Reason is required");
  return value.trim();
}
