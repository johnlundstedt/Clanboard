import { and, asc, eq, sql } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { getSetting } from "./db.js";
import { holidays } from "../schema.js";
import { badRequest, notFound } from "./errors.js";
import { todayStr } from "../modules/tasks/recurrence.js";
import { autoAssignHolidayIcon } from "./holiday-icons.js";
import { assertContentAllowed } from "./moderation.js";

// Holidays are admin-defined calendar dates. A recurring holiday repeats every
// year on its month/day (the stored year is only the anchor); a one-off holiday
// is the exact date and quietly drops out of the countdown once it has passed.

// Default dashboard look-ahead (admin-changeable in Admin → Holidays).
export const DEFAULT_HOLIDAY_LOOKAHEAD_DAYS = 45;
const MAX_HOLIDAY_LOOKAHEAD_DAYS = 3650;

export interface HolidayWire {
  id: number;
  name: string;
  date: string;
  recurring: 0 | 1;
  icon: string | null;
  created_at: string;
}

export interface UpcomingHolidayWire {
  id: number;
  name: string;
  date: string;
  days_until: number;
  icon: string;
}

function mapHoliday(h: typeof holidays.$inferSelect): HolidayWire {
  return {
    id: h.id,
    name: h.name,
    date: h.date,
    recurring: h.recurring ? 1 : 0,
    icon: h.icon,
    created_at: h.createdAt,
  };
}

function isValidDate(value: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === mo - 1 &&
    dt.getUTCDate() === d
  );
}

function normalizeDate(value: unknown): string {
  if (typeof value !== "string" || !isValidDate(value.trim())) {
    throw badRequest("Enter a valid date (YYYY-MM-DD)");
  }
  return value.trim();
}

function daysUntil(date: string, today: string): number {
  const a = Date.parse(`${date}T12:00:00Z`);
  const b = Date.parse(`${today}T12:00:00Z`);
  return Math.round((a - b) / 86400000);
}

// Next occurrence on or after `today`. A leap-day holiday simply skips the
// non-leap years instead of producing an invalid 02-29.
function nextAnnual(mmdd: string, today: string): string | null {
  const startYear = Number(today.slice(0, 4));
  for (let i = 0; i < 4; i++) {
    const candidate = `${startYear + i}-${mmdd}`;
    if (!isValidDate(candidate)) continue;
    if (candidate >= today) return candidate;
  }
  return null;
}

export async function listHolidays(db: DbClient, clanId = 1): Promise<HolidayWire[]> {
  const rows = await db
    .select()
    .from(holidays)
    .where(eq(holidays.clanId, clanId))
    // Calendar order (month/day) rather than anchor-year order, so an annual
    // holiday created years ago doesn't sort ahead of everything else.
    .orderBy(sql`substr(${holidays.date}, 6)`, asc(holidays.name))
    .all();
  return rows.map(mapHoliday);
}

export async function createHoliday(
  db: DbClient,
  body: Record<string, unknown>,
  clanId = 1
): Promise<HolidayWire> {
  const name = String(body.name ?? "").trim();
  if (!name) throw badRequest("name is required");
  await assertContentAllowed(db, clanId, name, "name");
  const date = normalizeDate(body.date);
  const recurring = body.recurring === undefined ? true : !!body.recurring;
  const icon =
    typeof body.icon === "string" && body.icon.trim()
      ? body.icon.trim()
      : autoAssignHolidayIcon(name);
  const [row] = await db
    .insert(holidays)
    .values({ clanId, name, date, recurring, icon })
    .returning()
    .all();
  return mapHoliday(row);
}

export async function updateHoliday(
  db: DbClient,
  id: number,
  body: Record<string, unknown>,
  clanId = 1
): Promise<HolidayWire> {
  const existing = await db
    .select()
    .from(holidays)
    .where(and(eq(holidays.clanId, clanId), eq(holidays.id, id)))
    .get();
  if (!existing) throw notFound("Holiday not found");
  const name = body.name !== undefined ? String(body.name).trim() : existing.name;
  if (!name) throw badRequest("name is required");
  if (body.name !== undefined) await assertContentAllowed(db, clanId, name, "name");
  const date = body.date !== undefined ? normalizeDate(body.date) : existing.date;
  const recurring = body.recurring !== undefined ? !!body.recurring : existing.recurring;
  // An explicit icon sticks; sending null/blank clears it back to the
  // name-based suggestion. An untouched legacy row also gets suggested.
  let icon = existing.icon;
  if (body.icon !== undefined) {
    icon =
      typeof body.icon === "string" && body.icon.trim()
        ? body.icon.trim()
        : autoAssignHolidayIcon(name);
  } else if (!icon) {
    icon = autoAssignHolidayIcon(name);
  }
  await db.update(holidays).set({ name, date, recurring, icon }).where(eq(holidays.id, id)).run();
  return mapHoliday({ ...existing, name, date, recurring, icon });
}

export async function deleteHoliday(db: DbClient, id: number, clanId = 1): Promise<void> {
  await db.delete(holidays).where(and(eq(holidays.clanId, clanId), eq(holidays.id, id))).run();
}

// Read the admin-configured look-ahead window, clamped to a sane range so a bad
// value can't hide every holiday or scan forever.
export async function holidayLookaheadDays(db: DbClient, clanId = 1): Promise<number> {
  const raw = Number(await getSetting(db, "holiday_lookahead_days", clanId));
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_HOLIDAY_LOOKAHEAD_DAYS;
  return Math.min(Math.floor(raw), MAX_HOLIDAY_LOOKAHEAD_DAYS);
}

// Upcoming holidays within `daysAhead` days, sorted by proximity. Recurring
// holidays roll to their next month/day occurrence; one-off holidays in the past
// are dropped. Timezone-aware "today" matches the rest of the dashboard.
export async function holidaysInWindow(
  db: DbClient,
  daysAhead = DEFAULT_HOLIDAY_LOOKAHEAD_DAYS,
  timezone?: string,
  clanId = 1
): Promise<UpcomingHolidayWire[]> {
  const today = todayStr(timezone);
  const rows = await db.select().from(holidays).where(eq(holidays.clanId, clanId)).all();
  const list: UpcomingHolidayWire[] = [];
  for (const h of rows) {
    let dateStr: string | null;
    if (h.recurring) {
      dateStr = nextAnnual(h.date.slice(5), today);
    } else {
      dateStr = h.date >= today ? h.date : null;
    }
    if (!dateStr) continue;
    const diff = daysUntil(dateStr, today);
    if (diff >= 0 && diff <= daysAhead) {
      list.push({
        id: h.id,
        name: h.name,
        date: dateStr,
        days_until: diff,
        icon: h.icon || autoAssignHolidayIcon(h.name),
      });
    }
  }
  list.sort((a, b) => a.days_until - b.days_until || a.name.localeCompare(b.name));
  return list;
}
