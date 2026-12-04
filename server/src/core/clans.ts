import { eq } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { badRequest } from "./errors.js";
import { clans } from "../schema.js";
import { assertContentAllowed } from "./moderation.js";

export async function getClanById(db: DbClient, clanId: number) {
  if (!Number.isInteger(clanId) || clanId <= 0) return null;
  const row = await db.select().from(clans).where(eq(clans.id, clanId)).get();
  return row ?? null;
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
