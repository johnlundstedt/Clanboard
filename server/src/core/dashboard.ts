import { and, asc, eq, inArray, isNotNull, isNull, notExists, or, sql } from "drizzle-orm";
import type { DbClient } from "./db.js";
import { getSetting, isModuleEnabled, setSetting } from "./db.js";
import { mealPlan, taskAssignees, taskOccurrences, tasks, users } from "../schema.js";
import { addDays, localDayStr, todayStr } from "../modules/tasks/recurrence.js";
import { HttpError, badRequest } from "./errors.js";
import { mapTaskRow, materializeTaskOccurrences } from "./tasks.js";
import { getEvents } from "./calendar.js";
import { holidaysInWindow, holidayLookaheadDays } from "./holidays.js";

// WMO weather codes -> [label, emoji] (same mapping the old handler used).
export const WMO_CODES: Record<number, [string, string]> = {
  0: ["Sunny", "☀"],
  1: ["Mostly clear", "🌤"],
  2: ["Partly cloudy", "⛅"],
  3: ["Overcast", "☁"],
  45: ["Foggy", "🌫"],
  48: ["Icy fog", "🌫"],
  51: ["Light drizzle", "🌦"],
  53: ["Drizzle", "🌧"],
  55: ["Heavy drizzle", "🌧"],
  61: ["Light rain", "🌦"],
  63: ["Rain", "🌧"],
  65: ["Heavy rain", "🌧"],
  66: ["Freezing rain", "🌧"],
  67: ["Freezing rain", "🌧"],
  71: ["Light snow", "🌨"],
  73: ["Snow", "🌨"],
  75: ["Heavy snow", "❄"],
  77: ["Snow grains", "🌨"],
  80: ["Rain showers", "🌦"],
  81: ["Rain showers", "🌧"],
  82: ["Violent showers", "🌧"],
  85: ["Snow showers", "🌨"],
  86: ["Snow showers", "🌨"],
  95: ["Thunderstorm", "⛈"],
  96: ["Thunderstorm + hail", "⛈"],
  99: ["Thunderstorm + hail", "⛈"],
};

export function cToF(c: number | null | undefined): number | null {
  return c == null ? null : (c * 9) / 5 + 32;
}

interface WeatherDay {
  date: string;
  max?: number | null;
  min?: number | null;
  code?: number | null;
  label?: string;
  icon?: string;
}

// Convert a daily weather day from the API (metric) into the configured units.
// `units` is 'imperial' | 'metric' | 'both'. Returns string temps suitable for
// direct display plus the raw metric values for the code's labels.
export function convertDay(day: WeatherDay, units: string): Record<string, unknown> {
  const out: Record<string, unknown> = { ...day };
  if (units === "imperial") {
    out.max = Math.round(cToF(day.max) as number);
    out.min = Math.round(cToF(day.min) as number);
    out.tempUnit = "F";
  } else if (units === "metric") {
    out.max = Math.round(day.max as number);
    out.min = Math.round(day.min as number);
    out.tempUnit = "C";
  } else {
    out.maxMetric = Math.round(day.max as number);
    out.minMetric = Math.round(day.min as number);
    out.maxImperial = Math.round(cToF(day.max) as number);
    out.minImperial = Math.round(cToF(day.min) as number);
    out.tempUnit = "both";
  }
  return out;
}

// The forecast is a per-household read the dashboard hits on every poll, but
// the underlying data changes at most hourly. Cache the converted daily panel
// for a short TTL so dashboard loads short-circuit instead of paying an external
// API round-trip (latency and a point of failure on the kiosk path).
const WEATHER_TTL_MS = 30 * 60 * 1000;
// Workers isolates share almost nothing, so on the Worker the cache lives in the
// runtime cache (caches.default); on Node (container + test suite) it falls back
// to an in-process Map. Both store the encoded panel + a fetch timestamp, so the
// TTL is enforced identically everywhere (the runtime cache may also evict at
// will, which is fine).
const nodeWeatherCache = new Map<string, { at: number; body: string }>();

// Only the slice of the CacheStorage API this helper touches.
interface WeatherCacheStore {
  match(key: Request | string): Promise<Response | null>;
  put(request: Request, response: Response): Promise<unknown>;
  delete(key: Request | string): Promise<unknown>;
}

function weatherCacheStore(): WeatherCacheStore | null {
  return (
    (globalThis as { caches?: { default?: WeatherCacheStore } }).caches?.default ?? null
  );
}

function weatherCacheKey(lat: string, lon: string, units: string): string {
  // Bucket on the UTC date: the forecast's day[0] is the location's "today", so
  // a new calendar day must refetch even if the 30-min TTL hasn't elapsed —
  // serving "yesterday" as the dashboard's leading panel is never correct.
  return `weather:${todayStr()}:${lat}:${lon}:${units}`;
}

async function weatherCacheGet(key: string): Promise<string | null> {
  const store = weatherCacheStore();
  if (store) {
    const url = `https://clanboard.invalid/weather?key=${key}`;
    const hit = await store.match(url);
    if (!hit) return null;
    const at = Number(hit.headers.get("x-weather-at") || "0");
    if (Date.now() - at > WEATHER_TTL_MS) {
      await store.delete(url);
      return null;
    }
    return await hit.text();
  }
  const rec = nodeWeatherCache.get(key);
  if (rec && Date.now() - rec.at <= WEATHER_TTL_MS) return rec.body;
  return null;
}

async function weatherCacheSet(key: string, body: string): Promise<void> {
  const store = weatherCacheStore();
  if (store) {
    const res = new Response(body, {
      headers: { "Content-Type": "application/json", "x-weather-at": String(Date.now()) },
    });
    await store.put(new Request(`https://clanboard.invalid/weather?key=${key}`), res);
    return;
  }
  nodeWeatherCache.set(key, { at: Date.now(), body });
}

export async function fetchWeather(lat: string, lon: string, units: string) {
  const cacheKey = weatherCacheKey(lat, lon, units);
  const cached = await weatherCacheGet(cacheKey);
  if (cached) return JSON.parse(cached) as Array<Record<string, unknown>>;

  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.searchParams.set("latitude", lat);
  url.searchParams.set("longitude", lon);
  url.searchParams.set("daily", "temperature_2m_max,temperature_2m_min,weather_code");
  url.searchParams.set("timezone", "auto");
  url.searchParams.set("forecast_days", "4");

  const res = await fetch(url);
  if (!res.ok) throw new HttpError(502, `Weather API ${res.status}`);
  const data = (await res.json()) as { daily?: { time?: string[]; weather_code?: number[]; temperature_2m_max?: number[]; temperature_2m_min?: number[] } };
  const daily = data.daily || {};
  const days = (daily.time || []).map((date, i) => {
    const code = daily.weather_code?.[i];
    const [label, icon] = WMO_CODES[code ?? -1] || ["Unknown", "🌡"];
    return convertDay(
      {
        date,
        max: daily.temperature_2m_max?.[i],
        min: daily.temperature_2m_min?.[i],
        code,
        label,
        icon,
      },
      units
    );
  });

  await weatherCacheSet(cacheKey, JSON.stringify(days));
  return days;
}

// City-name search via Open-Meteo Geocoding (free, no API key).
export async function geocode(q: string | undefined) {
  const query = (q || "").trim();
  if (!query) return { results: [] };
  const url = new URL("https://geocoding-api.open-meteo.com/v1/search");
  url.searchParams.set("name", query);
  url.searchParams.set("count", "6");
  url.searchParams.set("language", "en");
  url.searchParams.set("format", "json");
  let r: Response;
  try {
    r = await fetch(url);
  } catch (err) {
    throw new HttpError(502, err instanceof Error ? err.message : "Geocoding API error");
  }
  if (!r.ok) throw new HttpError(502, "Geocoding API error");
  const data = (await r.json()) as { results?: Array<{ name: string; admin1?: string; country?: string; country_code?: string; latitude: number; longitude: number }> };
  return {
    results: (data.results || []).map((x) => ({
      name: x.name,
      admin1: x.admin1 || null,
      country: x.country || null,
      country_code: x.country_code || null,
      latitude: x.latitude,
      longitude: x.longitude,
    })),
  };
}

// Reverse geocode (used by the "use my location" button to name the spot).
export async function reverseGeocode(lat: unknown, lon: unknown) {
  if (lat === undefined || lon === undefined) throw badRequest("lat and lon are required");
  const url = new URL("https://api.bigdatacloud.net/data/reverse-geocode-client");
  url.searchParams.set("latitude", String(lat));
  url.searchParams.set("longitude", String(lon));
  url.searchParams.set("localityLanguage", "en");
  url.searchParams.set("format", "json");
  try {
    const r = await fetch(url);
    if (!r.ok) return { name: null };
    const d = (await r.json()) as { city?: string; locality?: string; principalSubdivision?: string; countryName?: string };
    const parts = [d.city || d.locality, d.principalSubdivision, d.countryName].filter(Boolean);
    if (!parts.length) return { name: null };
    return { name: parts.join(", ") };
  } catch {
    return { name: null };
  }
}

export async function weatherSettings(db: DbClient, clanId = 1) {
  return {
    latitude: await getSetting(db, "latitude", clanId),
    longitude: await getSetting(db, "longitude", clanId),
    weather_location: await getSetting(db, "weather_location", clanId),
    weather_units: (await getSetting(db, "weather_units", clanId)) || "metric",
  };
}

export async function updateWeatherSettings(
  db: DbClient,
  body: Record<string, unknown>,
  clanId = 1
) {
  const { latitude, longitude, weather_location, weather_units } = body;
  if (latitude) await setSetting(db, "latitude", String(latitude), clanId);
  if (longitude) await setSetting(db, "longitude", String(longitude), clanId);
  if (weather_location !== undefined) await setSetting(db, "weather_location", String(weather_location), clanId);
  if (weather_units !== undefined) {
    const units = ["imperial", "metric", "both"].includes(String(weather_units))
      ? String(weather_units)
      : "metric";
    await setSetting(db, "weather_units", units, clanId);
  }
  return { ok: true };
}

interface BirthdayWire {
  name: string;
  date: string;
  days_until: number;
  turning_age: number;
}

export async function birthsInWindow(
  db: DbClient,
  daysAhead: number,
  timezone?: string,
  clanId = 1
): Promise<BirthdayWire[]> {
  const today = todayStr(timezone);
  const todayMMDD = today.slice(5);
  const nowYear = Number(today.slice(0, 4));

  const usersRows = await db
    .select({ name: users.name, birthday: users.birthday })
    .from(users)
    .where(eq(users.clanId, clanId))
    .all();
  const list: BirthdayWire[] = [];
  for (const u of usersRows) {
    if (!u.birthday) continue;
    const mmdd = u.birthday.slice(5);
    let offset = 0;
    if (mmdd < todayMMDD) offset = 1;
    const y = nowYear + offset;
    const d = new Date(`${y}-${mmdd}T12:00:00`);
    const dateStr = `${y}-${mmdd}`;
    const diff = Math.round((d.getTime() - new Date(`${today}T12:00:00`).getTime()) / 86400000);
    if (diff >= 0 && diff <= daysAhead) {
      const age = d.getFullYear() - Number(u.birthday.slice(0, 4));
      list.push({ name: u.name, date: dateStr, days_until: diff, turning_age: age });
    }
  }
  list.sort((a, b) => a.days_until - b.days_until || a.turning_age - b.turning_age);
  return list;
}

interface ChildRowWire {
  child: { id: number; name: string; photo_url: string | null };
  todays: ReturnType<typeof mapTaskRow>[];
  completed_today_count: number;
  total: number;
  done: number;
}

// Per-member "what's due today": tasks assigned to the member that are due
// today (started via due_at), overdue, or open with no due date. A task with
// several assignees appears on each of their lists (completion is shared).
// completedToday counts tasks they finished today (any task).
// Pass `userIds` to render rows only for those members (single-member view);
// otherwise every family member gets a row.
export async function childTodayRows(
  db: DbClient,
  userIds: number[] | null = null,
  timezone?: string,
  clanId = 1
): Promise<ChildRowWire[]> {
  const today = todayStr(timezone);
  const usersPromise = userIds
    ? db.select().from(users).where(and(eq(users.clanId, clanId), inArray(users.id, userIds))).all()
    : db.select().from(users).where(eq(users.clanId, clanId)).orderBy(asc(users.id)).all();
  const children = await usersPromise;
  const childIds = children.map((c) => c.id);
  if (!childIds.length) return [];

  // One household-wide pass: tasks joined to their assignees and to today's (if
  // any) occurrence row, so the whole list is served by a single statement
  // instead of a per-member query. A task with several assignees appears once
  // per child, exactly like the per-member EXISTS queries it replaces. A day
  // marked skipped doesn't count as an occurrence for today — that day was
  // deliberately taken off, so the task must not land on anyone's board.
  const rows = await db
    .select({ task: tasks, occurrence: taskOccurrences, userId: taskAssignees.userId })
    .from(taskAssignees)
    .innerJoin(
      tasks,
      and(eq(taskAssignees.taskId, tasks.id), eq(tasks.clanId, clanId))
    )
    .leftJoin(
      taskOccurrences,
      and(
        eq(taskOccurrences.clanId, clanId),
        eq(taskOccurrences.taskId, tasks.id),
        eq(taskOccurrences.occurrenceDate, today)
      )
    )
    .where(
      and(
        eq(taskAssignees.clanId, clanId),
        inArray(taskAssignees.userId, childIds),
        or(
          and(
            isNull(tasks.completedAt),
            or(isNull(tasks.dueAt), sql`substr(${tasks.dueAt}, 1, 10) <= ${today}`)
          ),
          and(
            sql`${taskOccurrences.id} IS NOT NULL`,
            isNull(taskOccurrences.skippedAt)
          )
        )
      )
    )
    .orderBy(sql`substr(${tasks.dueAt}, 1, 10), ${tasks.dueAt}, ${tasks.id}`)
    .all();

  const byChild = new Map<number, ChildRowWire>();
  for (const child of children) {
    byChild.set(child.id, {
      child: { id: child.id, name: child.name, photo_url: child.photoUrl },
      todays: [],
      completed_today_count: 0,
      total: 0,
      done: 0,
    });
  }
  for (const row of rows) {
    const entry = byChild.get(row.userId);
    if (!entry) continue;
    const wire = mapTaskRow(row.task);
    if (row.occurrence) {
      wire.due_today = true;
      // Same rule as annotateTodayOccurrences: the instance row is the whole
      // truth for the day, pending included, so a still-outstanding instance
      // can't inherit the repeat's rolling completed_at and read as done.
      wire.completed_at = row.occurrence.completedAt;
      wire.reviewed_at = row.occurrence.reviewedAt;
    }
    wire.completed_day = localDayStr(wire.completed_at, timezone);
    wire.reviewed_day = localDayStr(wire.reviewed_at, timezone);
    entry.todays.push(wire);
  }
  for (const entry of byChild.values()) {
    entry.total = entry.todays.length;
    entry.done = entry.todays.filter((t) => t.completed_at).length;
  }

  // Today's completion counts per member, in two statements (not two queries per
  // member): tasks finished today, and completed recurring instances recorded in
  // task_occurrences.
  //
  // The first one has to fetch the timestamps and bucket them here rather than
  // compare `substr(completed_at,1,10)` in SQL: completed_at is a UTC instant
  // while `today` is the viewer's calendar day, and for the last |UTC offset|
  // hours of the evening those are different days — an evening completion was
  // being filed under tomorrow. SQLite has no timezone database, so the
  // conversion can only happen in JS. Still a single statement for the whole
  // household.
  const completedRows = await db
    .select({ userId: taskAssignees.userId, completedAt: tasks.completedAt })
    .from(taskAssignees)
    .innerJoin(
      tasks,
      and(eq(taskAssignees.taskId, tasks.id), eq(tasks.clanId, clanId))
    )
    .where(
      and(
        eq(taskAssignees.clanId, clanId),
        inArray(taskAssignees.userId, childIds),
        isNotNull(tasks.completedAt)
      )
    )
    .all();
  const occurredByUser = await db
    .select({ userId: taskAssignees.userId, c: sql<number>`count(*)` })
    .from(taskAssignees)
    .innerJoin(
      taskOccurrences,
      and(
        eq(taskOccurrences.clanId, clanId),
        eq(taskOccurrences.taskId, taskAssignees.taskId)
      )
    )
    .where(
      and(
        eq(taskAssignees.clanId, clanId),
        inArray(taskAssignees.userId, childIds),
        eq(taskOccurrences.occurrenceDate, today),
        isNotNull(taskOccurrences.completedAt)
      )
    )
    .groupBy(taskAssignees.userId)
    .all();

  for (const r of completedRows) {
    if (localDayStr(r.completedAt, timezone) !== today) continue;
    const entry = byChild.get(r.userId);
    if (entry) entry.completed_today_count += 1;
  }
  for (const r of occurredByUser) {
    const entry = byChild.get(r.userId);
    if (entry) entry.completed_today_count += Number(r.c ?? 0);
  }

  return [...byChild.values()];
}

// Days of household schedule the dashboard carries: today plus the next
// SCHEDULE_DAYS - 1, which is what the "coming up" strip under today's events
// shows before it defers to the full Calendar page.
export const SCHEDULE_DAYS = 7;

// The dashboard's schedule: every enabled calendar's events from `from` (the
// viewer's today) for `days` days, stamped with the viewer's own day/time and
// ordered the way a day reads — all-day events first, then by clock time.
//
// The SQL window in getEvents runs on the stored start_at, which is a UTC
// instant for timed events but a plain local date for all-day ones. Reading the
// local dates as UTC and padding a day on each side covers every viewer offset
// (UTC-12 … UTC+14), and the local_date filter then trims that padding back off.
export async function scheduleEvents(
  db: DbClient,
  from: string,
  days = SCHEDULE_DAYS,
  timezone?: string,
  clanId = 1
) {
  const lastDate = addDays(from, Math.max(days, 1) - 1);
  const start = new Date(`${addDays(from, -1)}T00:00:00Z`).toISOString();
  const end = new Date(`${addDays(lastDate, 2)}T00:00:00Z`).toISOString();
  const events = (await getEvents(db, start, end, timezone, clanId)).filter(
    (e) => e.local_date != null && e.local_date >= from && e.local_date <= lastDate
  );
  return events.sort(
    (a, b) =>
      (a.local_date! < b.local_date! ? -1 : a.local_date! > b.local_date! ? 1 : 0) ||
      // All-day leads the day; the rest run by clock time, undated last.
      (a.all_day === b.all_day ? 0 : a.all_day ? -1 : 1) ||
      (a.local_time || "").localeCompare(b.local_time || "") ||
      (a.start_at || "").localeCompare(b.start_at || "")
  );
}

// Household dashboard: weather, birthdays, per-member task rows, unassigned
// tasks, today's meals, and the coming week's schedule. `user_id` narrows to a
// single member (wall display).
export async function getDashboard(
  db: DbClient,
  opts: { user_id?: string | number; timezone?: string } = {},
  clanId = 1
) {
  const lat = await getSetting(db, "latitude", clanId);
  const lon = await getSetting(db, "longitude", clanId);
  const units = (await getSetting(db, "weather_units", clanId)) || "metric";

  // Keep recurring-task instances materialized and completed rows rolled, so
  // the per-member queries below read a consistent, up-to-date schedule.
  await materializeTaskOccurrences(db, { timezone: opts.timezone, clanId });

  let weather = null;
  if (lat && lon) {
    try {
      weather = await fetchWeather(lat, lon, units);
    } catch (err) {
      console.error("[dashboard] weather:", err instanceof Error ? err.message : err);
      weather = null;
    }
  }

  const upcomingBirthdays = await birthsInWindow(db, 30, opts.timezone, clanId);
  const upcomingHolidays = await holidaysInWindow(
    db,
    await holidayLookaheadDays(db, clanId),
    opts.timezone,
    clanId
  );

  const userId = opts.user_id ? Number(opts.user_id) : null;
  const member = userId
    ? await db
        .select()
        .from(users)
        .where(and(eq(users.id, userId), eq(users.clanId, clanId)))
        .get()
    : null;
  const children = member
    ? await childTodayRows(db, [member.id], opts.timezone, clanId)
    : await childTodayRows(db, null, opts.timezone, clanId);

  let unassigned: ReturnType<typeof mapTaskRow>[] = [];
  if (!member) {
    const rows = await db
      .select()
      .from(tasks)
      .where(
        and(
          eq(tasks.clanId, clanId),
          isNull(tasks.completedAt),
          notExists(
            db
              .select({ one: sql`1` })
              .from(taskAssignees)
              .where(and(eq(taskAssignees.clanId, clanId), eq(taskAssignees.taskId, tasks.id)))
          )
        )
      )
      .orderBy(sql`substr(${tasks.dueAt}, 1, 10) IS NULL, ${tasks.dueAt}, ${tasks.id}`)
      .all();
    unassigned = rows.map(mapTaskRow);
  }

  const todayDate = todayStr(opts.timezone);
  const todayMeals: Record<string, string | null> = {};
  if (await isModuleEnabled(db, "meal-plan", clanId)) {
    const rows = await db
      .select({ mealSlot: mealPlan.mealSlot, text: mealPlan.text })
      .from(mealPlan)
      .where(and(eq(mealPlan.clanId, clanId), eq(mealPlan.date, todayDate)))
      .all();
    for (const row of rows) todayMeals[row.mealSlot] = row.text as string;
  }

  // Schedule comes from the Calendar module's cache, so it follows that module's
  // on/off switch like the meal plan does. Nothing to show is the common case,
  // so the absent-calendar branch stays silent rather than erroring.
  let upcomingEvents: Awaited<ReturnType<typeof scheduleEvents>> = [];
  if (await isModuleEnabled(db, "calendar", clanId)) {
    try {
      upcomingEvents = await scheduleEvents(db, todayDate, SCHEDULE_DAYS, opts.timezone, clanId);
    } catch (err) {
      console.error("[dashboard] schedule:", err instanceof Error ? err.message : err);
    }
  }

  return { date: todayDate, weather, children, upcomingBirthdays, upcomingHolidays, unassigned, todayMeals, upcomingEvents };
}