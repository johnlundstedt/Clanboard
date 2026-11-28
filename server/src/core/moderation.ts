import { and, eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { badRequest } from "./errors.js";
import { auditEntries, moderationTerms } from "../schema.js";

export const MODERATION_MESSAGE = "Please use family-friendly language for this field.";
export const MODERATION_TOO_LONG_MESSAGE =
  "This field is too long. Please use family-friendly language and shorten it.";
export const MODERATION_BLOCKED_CODE = "content_moderation.blocked";
export const MODERATION_TOO_LONG_CODE = "content_moderation.too_long";
export const MAX_MODERATED_TEXT_LENGTH = 20000;
export const BUILTIN_MODERATION_VERSION = 1;
const POLICY_CACHE_TTL_MS = 10_000;

const LEETSubstitutions: Record<string, string> = {
  "0": "o",
  "1": "i",
  "3": "e",
  "4": "a",
  "5": "s",
  "7": "t",
  "8": "b",
};

export const BUILTIN_MODERATION_TERMS: ReadonlyArray<{
  term: string;
  category: string;
}> = [
  { term: "asshole", category: "profanity" },
  { term: "bastard", category: "profanity" },
  { term: "bullshit", category: "profanity" },
  { term: "crap", category: "profanity" },
  { term: "crxp", category: "profanity" },
  { term: "damn", category: "profanity" },
  { term: "dumbass", category: "insult" },
  { term: "go die", category: "harmful" },
  { term: "hate you", category: "harmful" },
  { term: "hell", category: "profanity" },
  { term: "idiot", category: "insult" },
  { term: "kill yourself", category: "harmful" },
  { term: "loser", category: "insult" },
  { term: "shut up", category: "insult" },
  { term: "stupid", category: "insult" },
  { term: "sucks", category: "insult" },
];

interface ModerationPolicyTerm {
  term: string;
  normalizedTerm: string;
}

interface ModerationPolicy {
  blocked: ModerationPolicyTerm[];
  allowed: ModerationPolicyTerm[];
}

interface PolicyCacheEntry {
  policy: ModerationPolicy;
  loadedAt: number;
}

export interface ModerationActor {
  type: "operator" | "member";
  id: number;
}

export interface ModerationTermView {
  id: number;
  scope: "global" | "clan";
  clanId: number;
  kind: "block" | "allow";
  term: string;
  category: string | null;
  createdByType: string;
  createdById: number;
  updatedByType: string;
  updatedById: number;
  createdAt: string;
  updatedAt: string;
}

export interface ModerationResult {
  allowed: boolean;
  field?: string;
  code?: string;
  message?: string;
}

const MODERATION_EXEMPT_FIELDS = new Set([
  "password",
  "current_password",
  "new_password",
  "password_confirmation",
  "password_reset",
  "reset_token",
  "api_key",
  "apikey",
  "support_note",
  "operator_note",
]);

const policyCache = new Map<number, PolicyCacheEntry>();
let moderationEnabled = true;

export const moderationCacheStats = {
  loads: 0,
  hits: 0,
  invalidations: 0,
};

export function moderationEnabledFromEnv(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return !["0", "false", "no", "off", "disabled"].includes(String(value).trim().toLowerCase());
}

export function configureModeration(input: { enabled?: boolean }): void {
  moderationEnabled = input.enabled ?? true;
  invalidateModerationCache();
}

export function isModerationEnabled(): boolean {
  return moderationEnabled;
}

export function normalizeModerationText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200B-\u200F\u2060\uFEFF]/g, "")
    .replace(/[\p{L}\p{N}]+/gu, (word) =>
      word.replace(/[0134578]/g, (char) => LEETSubstitutions[char] ?? char)
    )
    .replace(/(.)\1{2,}/g, "$1")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

function containsPhrase(tokens: string[], phrase: string[]): boolean {
  if (!phrase.length || phrase.length > tokens.length) return false;
  for (let i = 0; i <= tokens.length - phrase.length; i += 1) {
    let matches = true;
    for (let j = 0; j < phrase.length; j += 1) {
      if (tokens[i + j] !== phrase[j]) {
        matches = false;
        break;
      }
    }
    if (matches) return true;
  }
  return false;
}

function matchesTerm(tokens: string[], term: ModerationPolicyTerm): boolean {
  return containsPhrase(tokens, term.normalizedTerm.split(" ").filter(Boolean));
}

function termView(row: typeof moderationTerms.$inferSelect): ModerationTermView {
  return {
    id: row.id,
    scope: row.scope as "global" | "clan",
    clanId: row.clanId,
    kind: row.kind as "block" | "allow",
    term: row.term,
    category: row.category,
    createdByType: row.createdByType,
    createdById: row.createdById,
    updatedByType: row.updatedByType,
    updatedById: row.updatedById,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function invalidateModerationCache(clanId?: number): void {
  moderationCacheStats.invalidations += 1;
  if (clanId === undefined) {
    policyCache.clear();
    return;
  }
  policyCache.delete(clanId);
}

async function loadPolicy(db: DbClient, clanId: number): Promise<ModerationPolicy> {
  const rows = await db
    .select()
    .from(moderationTerms)
    .where(and(eq(moderationTerms.clanId, 0), eq(moderationTerms.scope, "global")))
    .all();
  const clanRows =
    clanId === 0
      ? []
      : await db
          .select()
          .from(moderationTerms)
          .where(and(eq(moderationTerms.clanId, clanId), eq(moderationTerms.scope, "clan")))
          .all();
  const toTerm = (row: typeof moderationTerms.$inferSelect): ModerationPolicyTerm => ({
    term: row.term,
    normalizedTerm: normalizeModerationText(row.term),
  });
  const blocked: ModerationPolicyTerm[] = [
    ...BUILTIN_MODERATION_TERMS.map((entry) => ({
      term: entry.term,
      normalizedTerm: normalizeModerationText(entry.term),
    })),
    ...rows.filter((row) => row.kind === "block").map(toTerm),
    ...clanRows.filter((row) => row.kind === "block").map(toTerm),
  ];
  const allowed: ModerationPolicyTerm[] = clanRows
    .filter((row) => row.kind === "allow")
    .map(toTerm);
  return { blocked, allowed };
}

async function policyFor(db: DbClient, clanId: number): Promise<ModerationPolicy> {
  const key = Number.isInteger(clanId) && clanId > 0 ? clanId : 0;
  const cached = policyCache.get(key);
  if (cached && Date.now() - cached.loadedAt < POLICY_CACHE_TTL_MS) {
    moderationCacheStats.hits += 1;
    return cached.policy;
  }
  moderationCacheStats.loads += 1;
  const policy = await loadPolicy(db, key);
  policyCache.set(key, { policy, loadedAt: Date.now() });
  return policy;
}

export async function evaluateContent(
  db: DbClient,
  clanId: number,
  value: unknown,
  field: string
): Promise<ModerationResult> {
  if (!moderationEnabled || typeof value !== "string" || MODERATION_EXEMPT_FIELDS.has(field)) {
    return { allowed: true };
  }
  if (value.length > MAX_MODERATED_TEXT_LENGTH) {
    return {
      allowed: false,
      field,
      code: MODERATION_TOO_LONG_CODE,
      message: MODERATION_TOO_LONG_MESSAGE,
    };
  }
  const normalized = normalizeModerationText(value);
  if (!normalized) return { allowed: true };
  const tokens = normalized.split(" ").filter(Boolean);
  const policy = await policyFor(db, clanId);
  if (
    policy.blocked.some(
      (term) =>
        !policy.allowed.some((allow) =>
          matchesTerm(term.normalizedTerm.split(" ").filter(Boolean), allow)
        ) && matchesTerm(tokens, term)
    )
  ) {
    return {
      allowed: false,
      field,
      code: MODERATION_BLOCKED_CODE,
      message: MODERATION_MESSAGE,
    };
  }
  return { allowed: true };
}

export async function assertContentAllowed(
  db: DbClient,
  clanId: number,
  value: unknown,
  field: string
): Promise<void> {
  const result = await evaluateContent(db, clanId, value, field);
  if (!result.allowed) {
    throw badRequest(result.message ?? MODERATION_MESSAGE, {
      field: result.field ?? field,
      code: result.code ?? MODERATION_BLOCKED_CODE,
    });
  }
}

async function normalizeTerm(value: unknown): Promise<string> {
  if (typeof value !== "string") throw badRequest("term is required");
  const term = value.trim();
  if (!term) throw badRequest("term is required");
  if (term.length > 120) throw badRequest("term is too long");
  const normalized = normalizeModerationText(term);
  if (!normalized) throw badRequest("term is required");
  return normalized;
}

async function writePolicyAudit(
  db: DbClient,
  input: {
    clanId: number;
    actor: ModerationActor;
    action: string;
    targetId: number;
    oldValues: Record<string, unknown>;
    newValues: Record<string, unknown>;
  }
): Promise<void> {
  await db
    .insert(auditEntries)
    .values({
      clanId: input.clanId > 0 ? input.clanId : null,
      actorType: input.actor.type,
      actorId: input.actor.id,
      action: input.action,
      targetType: "moderation_term",
      targetId: input.targetId,
      oldValues: JSON.stringify(input.oldValues),
      newValues: JSON.stringify(input.newValues),
      createdAt: new Date().toISOString(),
    })
    .run();
}

async function findTerm(
  db: DbClient,
  scope: "global" | "clan",
  clanId: number,
  id: number
): Promise<typeof moderationTerms.$inferSelect | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const row = await db
    .select()
    .from(moderationTerms)
    .where(
      and(eq(moderationTerms.id, id), eq(moderationTerms.scope, scope), eq(moderationTerms.clanId, clanId))
    )
    .get();
  return row ?? null;
}

async function upsertTerm(
  db: DbClient,
  input: {
    scope: "global" | "clan";
    clanId: number;
    kind: "block" | "allow";
    term: string;
    category: string | null;
    actor: ModerationActor;
  }
): Promise<ModerationTermView> {
  const normalizedTerm = await normalizeTerm(input.term);
  const now = new Date().toISOString();
  const existing = await db
    .select()
    .from(moderationTerms)
    .where(
      and(
        eq(moderationTerms.scope, input.scope),
        eq(moderationTerms.clanId, input.clanId),
        eq(moderationTerms.kind, input.kind),
        eq(moderationTerms.normalizedTerm, normalizedTerm)
      )
    )
    .get();
  if (existing) {
    await db
      .update(moderationTerms)
      .set({
        term: input.term.trim(),
        category: input.category,
        updatedByType: input.actor.type,
        updatedById: input.actor.id,
        updatedAt: now,
      })
      .where(eq(moderationTerms.id, existing.id))
      .run();
    await writePolicyAudit(db, {
      clanId: input.clanId,
      actor: input.actor,
      action: `moderation.${input.scope}.${input.kind}.update`,
      targetId: existing.id,
      oldValues: termView(existing) as unknown as Record<string, unknown>,
      newValues: {
        scope: input.scope,
        clanId: input.clanId,
        kind: input.kind,
        term: input.term.trim(),
        category: input.category,
      },
    });
    invalidateModerationCache(input.clanId > 0 ? input.clanId : undefined);
    const updated = await findTerm(db, input.scope, input.clanId, existing.id);
    if (!updated) throw new Error("Unable to load moderation term");
    return termView(updated);
  }
  const created = await db
    .insert(moderationTerms)
    .values({
      scope: input.scope,
      clanId: input.clanId,
      kind: input.kind,
      term: input.term.trim(),
      normalizedTerm,
      category: input.category,
      createdByType: input.actor.type,
      createdById: input.actor.id,
      updatedByType: input.actor.type,
      updatedById: input.actor.id,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
    .get();
  if (!created) throw new Error("Unable to load moderation term");
  await writePolicyAudit(db, {
    clanId: input.clanId,
    actor: input.actor,
    action: `moderation.${input.scope}.${input.kind}.create`,
    targetId: created.id,
    oldValues: {},
    newValues: {
      scope: input.scope,
      clanId: input.clanId,
      kind: input.kind,
      term: input.term.trim(),
      category: input.category,
    },
  });
  invalidateModerationCache(input.clanId > 0 ? input.clanId : undefined);
  return termView(created);
}

async function removeTerm(
  db: DbClient,
  input: {
    scope: "global" | "clan";
    clanId: number;
    kind: "block" | "allow";
    id: number;
    actor: ModerationActor;
  }
): Promise<void> {
  const existing = await findTerm(db, input.scope, input.clanId, input.id);
  if (!existing || existing.kind !== input.kind) throw badRequest("Term not found");
  await db.delete(moderationTerms).where(eq(moderationTerms.id, existing.id)).run();
  await writePolicyAudit(db, {
    clanId: input.clanId,
    actor: input.actor,
    action: `moderation.${input.scope}.${input.kind}.delete`,
    targetId: existing.id,
    oldValues: termView(existing) as unknown as Record<string, unknown>,
    newValues: {},
  });
  invalidateModerationCache(input.clanId > 0 ? input.clanId : undefined);
}

export async function listGlobalBlockTerms(db: DbClient): Promise<ModerationTermView[]> {
  const rows = await db
    .select()
    .from(moderationTerms)
    .where(and(eq(moderationTerms.scope, "global"), eq(moderationTerms.clanId, 0)))
    .orderBy(moderationTerms.term)
    .all();
  return rows.filter((row) => row.kind === "block").map(termView);
}

export async function listClanPolicyTerms(
  db: DbClient,
  clanId: number
): Promise<{ allow: ModerationTermView[]; block: ModerationTermView[] }> {
  if (!Number.isInteger(clanId) || clanId <= 0) throw badRequest("Invalid clan id");
  const rows = await db
    .select()
    .from(moderationTerms)
    .where(and(eq(moderationTerms.scope, "clan"), eq(moderationTerms.clanId, clanId)))
    .orderBy(moderationTerms.term)
    .all();
  return {
    allow: rows.filter((row) => row.kind === "allow").map(termView),
    block: rows.filter((row) => row.kind === "block").map(termView),
  };
}

export function addGlobalBlockTerm(
  db: DbClient,
  actor: ModerationActor,
  term: string
): Promise<ModerationTermView> {
  return upsertTerm(db, {
    scope: "global",
    clanId: 0,
    kind: "block",
    term,
    category: "operator",
    actor,
  });
}

export function removeGlobalBlockTerm(
  db: DbClient,
  actor: ModerationActor,
  id: number
): Promise<void> {
  return removeTerm(db, { scope: "global", clanId: 0, kind: "block", id, actor });
}

export function addClanAllowTerm(
  db: DbClient,
  clanId: number,
  actor: ModerationActor,
  term: string
): Promise<ModerationTermView> {
  return upsertTerm(db, { scope: "clan", clanId, kind: "allow", term, category: null, actor });
}

export function removeClanAllowTerm(
  db: DbClient,
  clanId: number,
  actor: ModerationActor,
  id: number
): Promise<void> {
  return removeTerm(db, { scope: "clan", clanId, kind: "allow", id, actor });
}

export function addClanBlockTerm(
  db: DbClient,
  clanId: number,
  actor: ModerationActor,
  term: string
): Promise<ModerationTermView> {
  return upsertTerm(db, { scope: "clan", clanId, kind: "block", term, category: null, actor });
}

export function removeClanBlockTerm(
  db: DbClient,
  clanId: number,
  actor: ModerationActor,
  id: number
): Promise<void> {
  return removeTerm(db, { scope: "clan", clanId, kind: "block", id, actor });
}
