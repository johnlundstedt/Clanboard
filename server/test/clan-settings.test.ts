import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { getAdminSettings, setModuleEnabled, updateAdminSettings } from "../src/core/admin.js";
import { initConfig } from "../src/core/config.js";
import { memberEnabledModules } from "../src/core/auth.js";
import { ensureModuleRow, isModuleEnabled } from "../src/core/db.js";
import {
  createHoliday,
  holidayLookaheadDays,
  listHolidays,
} from "../src/core/holidays.js";
import { weatherSettings, updateWeatherSettings } from "../src/core/dashboard.js";
import { clans, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

describe.each([
  ["sqlite", makeSqliteDatabase],
  ["d1", makeD1Database],
] as const)("clan-owned settings (%s)", (name, makeDatabase) => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await makeDatabase();
    await db.reset();
    await db.db.insert(clans).values({ id: 2, name: "Smiths" }).run();
    await ensureModuleRow(db.db, "lists", 1);
    await ensureModuleRow(db.db, "lists", 2);
  });

  afterEach(() => {
    initConfig({});
  });

  afterAll(async () => {
    await db.close();
    if (name === "d1") await closeD1();
  });

  it("keeps family names and weather settings per clan", async () => {
    await updateAdminSettings(db.db, {
      family_name: "Default",
      weather_location: "London",
      weather_units: "metric",
    }, 1);
    await updateAdminSettings(db.db, {
      family_name: "Smiths",
      weather_location: "Oslo",
      weather_units: "imperial",
    }, 2);

    expect((await getAdminSettings(db.db, 1)).family_name).toBe("Default");
    expect((await getAdminSettings(db.db, 2)).family_name).toBe("Smiths");
    expect(await weatherSettings(db.db, 1)).toMatchObject({
      weather_location: "London",
      weather_units: "metric",
    });
    expect(await weatherSettings(db.db, 2)).toMatchObject({
      weather_location: "Oslo",
      weather_units: "imperial",
    });

    await updateWeatherSettings(db.db, { weather_location: "Bergen" }, 2);
    expect((await weatherSettings(db.db, 1)).weather_location).toBe("London");
    expect((await weatherSettings(db.db, 2)).weather_location).toBe("Bergen");
  });

  it("keeps module toggles and member module lists per clan", async () => {
    await setModuleEnabled(db.db, "lists", false, 2);
    expect(await isModuleEnabled(db.db, "lists", 1)).toBe(true);
    expect(await isModuleEnabled(db.db, "lists", 2)).toBe(false);

    const [first] = await db.db
      .insert(users)
      .values([
        { clanId: 1, name: "A", loginEnabled: true },
        { clanId: 2, name: "B", loginEnabled: true },
      ])
      .returning();
    const second = { ...first, id: first.id + 1 };
    expect(await memberEnabledModules(db.db, { ...first, is_admin: false, role_id: null }, 1)).toContain("lists");
    expect(await memberEnabledModules(db.db, { ...second, is_admin: false, role_id: null }, 2)).not.toContain("lists");
  });

  it("keeps holiday settings and rows per clan", async () => {
    await updateAdminSettings(db.db, { holiday_lookahead_days: 7 }, 1);
    await updateAdminSettings(db.db, { holiday_lookahead_days: 30 }, 2);
    await createHoliday(db.db, { name: "Default Day", date: "2026-01-01", recurring: true }, 1);
    await createHoliday(db.db, { name: "Smiths Day", date: "2026-02-02", recurring: true }, 2);

    expect(await holidayLookaheadDays(db.db, 1)).toBe(7);
    expect(await holidayLookaheadDays(db.db, 2)).toBe(30);
    expect((await listHolidays(db.db, 1)).map((h) => h.name)).toEqual(["Default Day"]);
    expect((await listHolidays(db.db, 2)).map((h) => h.name)).toEqual(["Smiths Day"]);
  });

  it("keeps speaking rates per clan", async () => {
    await updateAdminSettings(db.db, { speech_rate: 0.75 }, 1);
    await updateAdminSettings(db.db, { speech_rate: 1.25 }, 2);

    expect((await getAdminSettings(db.db, 1)).speech_rate).toBe(0.75);
    expect((await getAdminSettings(db.db, 2)).speech_rate).toBe(1.25);
  });

  it("reports the deployment site URL and ignores legacy writes", async () => {
    initConfig({ SITE_URL: "https://env.test/" });
    await updateAdminSettings(db.db, { site_url: "https://legacy.test" }, 2);

    expect(await getAdminSettings(db.db, 2)).toMatchObject({
      site_url: "https://env.test",
      site_url_source: "environment",
    });
  });
});
