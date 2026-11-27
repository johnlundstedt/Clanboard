import { eq } from "drizzle-orm";
import { getConfig } from "./config.js";
import type { DbClient } from "./db.js";
import { clans } from "../schema.js";

export interface ClanQuotas {
  members: number;
  calendars: number;
  uploadBytes: number;
}

export async function getClanQuotas(db: DbClient, clanId: number): Promise<ClanQuotas> {
  const defaults = getConfig().quotas;
  const clan = await db
    .select({
      memberQuota: clans.memberQuota,
      calendarQuota: clans.calendarQuota,
      uploadQuota: clans.uploadQuota,
    })
    .from(clans)
    .where(eq(clans.id, clanId))
    .get();
  return {
    members: clan?.memberQuota ?? defaults.members,
    calendars: clan?.calendarQuota ?? defaults.calendars,
    uploadBytes: clan?.uploadQuota ?? defaults.uploadBytes,
  };
}
