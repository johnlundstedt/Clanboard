import { and, eq, ne } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { badRequest, HttpError } from "./errors.js";
import { clans } from "../schema.js";
import { assertContentAllowed } from "./moderation.js";

const RESERVED_SLUGS = new Set([
  "api",
  "admin",
  "assets",
  "c",
  "invite",
  "kiosk",
  "login",
  "signup",
  "static",
  "www",
]);

const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function normalizeSlug(slug: unknown): string | null {
  if (typeof slug !== "string") return null;
  const value = slug.trim().toLowerCase();
  if (!SLUG_RE.test(value) || value.length < 3 || value.length > 30) return null;
  if (RESERVED_SLUGS.has(value)) return null;
  return value;
}

export function validateSlug(slug: unknown): string {
  const value = normalizeSlug(slug);
  if (!value) throw badRequest("Invalid clan slug");
  return value;
}

export async function getClanById(db: DbClient, clanId: number) {
  if (!Number.isInteger(clanId) || clanId <= 0) return null;
  const row = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  return row ?? null;
}

export async function resolveClanBySlug(db: DbClient, slug: unknown) {
  const value = normalizeSlug(slug);
  if (!value) return null;
  const row = await db.select().from(clans).where(eq(clans.slug, value)).get();
  return row ?? null;
}

export async function requireClanBySlug(db: DbClient, slug: unknown) {
  const clan = await resolveClanBySlug(db, slug);
  if (!clan) throw new HttpError(404, "Clan not found");
  return clan;
}

export async function assertSlugAvailable(
  db: DbClient,
  slug: unknown,
  exceptClanId?: number
): Promise<string> {
  const value = validateSlug(slug);
  const existing = await db
    .select({ id: clans.id })
    .from(clans)
    .where(exceptClanId ? and(eq(clans.slug, value), ne(clans.id, exceptClanId)) : eq(clans.slug, value))
    .get();
  if (existing) throw new HttpError(409, "That clan URL is already taken");
  return value;
}

export async function setClanName(db: DbClient, clanId: number, name: unknown): Promise<void> {
  if (typeof name !== "string" || !name.trim()) throw badRequest("Clan name is required");
  await assertContentAllowed(db, clanId, name, "clan_name");
  await db
    .update(clans)
    .set({ name: name.trim().slice(0, 80), updatedAt: new Date().toISOString() })
    .where(eq(clans.id, clanId))
    .run();
}
