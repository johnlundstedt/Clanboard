import { readFile } from "node:fs/promises";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { verifyPassword } from "../src/core/auth.js";
import { applyDemoReset } from "../src/core/demo-reset.js";
import { DEMO_RESET_SQL } from "../src/db/demo-reset-sql.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

let db: TestDatabase;
let resetSql: string;

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function mondayOf(date = new Date()): string {
  const day = (date.getUTCDay() + 6) % 7;
  return isoDate(new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day)));
}

function addDays(date: string, days: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return isoDate(parsed);
}

async function rows(sql: string): Promise<Record<string, unknown>[]> {
  return db.queryAll(sql);
}

async function count(sql: string): Promise<number> {
  const result = await rows(sql);
  return Number(result[0]?.c ?? 0);
}

async function scalar<T = unknown>(sql: string): Promise<T> {
  const result = await rows(sql);
  const first = result[0];
  if (!first) return undefined as T;
  return Object.values(first)[0] as T;
}

async function reset(): Promise<void> {
  await applyDemoReset(db.raw);
}

async function snapshot(): Promise<unknown> {
  return {
    clan: await rows("SELECT name, operational_status, billing_status FROM clans ORDER BY id"),
    users: await rows("SELECT name, birthday, role_id, is_admin, email, login_enabled FROM users ORDER BY id"),
    roles: await rows("SELECT name FROM member_roles ORDER BY id"),
    categories: await rows("SELECT name, is_default FROM task_categories ORDER BY id"),
    tasks: await rows("SELECT name, category_id, due_at, recurrence_type, requires_adult_review FROM tasks ORDER BY id"),
    assignees: await rows("SELECT task_id, user_id FROM task_assignees ORDER BY task_id, user_id"),
    lists: await rows("SELECT name FROM lists ORDER BY id"),
    items: await rows("SELECT list_id, text, checked FROM list_items ORDER BY id"),
    meals: await rows("SELECT date, meal_slot, text FROM meal_plan ORDER BY id"),
  };
}

describe("demo reset SQL", () => {
  beforeAll(async () => {
    db = await makeSqliteDatabase();
    resetSql = await readFile(new URL("../sql/demo-reset.sql", import.meta.url), "utf8");
  });

  afterAll(async () => {
    await db.close();
  });

  beforeEach(async () => {
    await db.reset();
  });

  it("embeds the reset SQL source in the Worker module", async () => {
    expect(DEMO_RESET_SQL).toBe(resetSql.trim());
    expect(DEMO_RESET_SQL).toContain("DELETE FROM task_occurrences");
    expect(DEMO_RESET_SQL).toContain("INSERT INTO clans");
  });

  it("executes all reset statements without foreign-key errors", async () => {
    await reset();
    expect(await count("SELECT COUNT(*) AS c FROM clans")).toBe(1);
  });

  it("seeds a writable, fully-enabled Fraser tenant", async () => {
    await reset();
    expect(await scalar("SELECT name FROM clans WHERE id = 1")).toBe("Fraser");
    expect(await scalar("SELECT operational_status FROM clans WHERE id = 1")).toBe("active");
    expect(await scalar("SELECT billing_status FROM clans WHERE id = 1")).toBe("active");
    expect(await scalar("SELECT onboarding_completed_at FROM clans WHERE id = 1")).not.toBeNull();
    expect(await count("SELECT COUNT(*) AS c FROM modules WHERE clan_id = 1 AND enabled = 1")).toBe(6);
    expect(await count("SELECT COUNT(*) AS c FROM member_roles WHERE clan_id = 1")).toBe(3);
    expect(await count("SELECT COUNT(*) AS c FROM role_modules WHERE clan_id = 1")).toBe(12);
    expect(await count("SELECT COUNT(*) AS c FROM task_categories WHERE clan_id = 1")).toBe(3);
    expect(await scalar("SELECT value FROM settings WHERE clan_id = 1 AND key = 'system.onboarding_backfill_v1'")).toBe("1");
    expect(await scalar("SELECT name FROM clans WHERE id = 1")).toBe("Fraser");
    expect(await count("SELECT COUNT(*) AS c FROM settings WHERE key = 'family_name'")).toBe(0);
    expect(await scalar("SELECT billing_plan FROM billing_identities WHERE clan_id = 1")).toBe("active");
  });

  it("seeds the shared owner login and five family members", async () => {
    await reset();
    expect(await count("SELECT COUNT(*) AS c FROM users WHERE clan_id = 1")).toBe(5);
    expect((await rows("SELECT name FROM users ORDER BY id")).map((row) => row.name)).toEqual([
      "Claire",
      "Jamie",
      "Brianna",
      "William",
      "Frances",
    ]);
    expect(await scalar("SELECT email FROM users WHERE id = 1")).toBe("demo@clanboard.app");
    expect(await scalar("SELECT is_admin FROM users WHERE id = 1")).toBe(1);
    expect(await scalar("SELECT login_enabled FROM users WHERE id = 1")).toBe(1);
    const hash = await scalar<string>("SELECT password_hash FROM users WHERE id = 1");
    expect(verifyPassword("Demo1234!", hash)).toBe(true);
    expect(await scalar("SELECT name FROM member_roles WHERE id = (SELECT role_id FROM users WHERE id = 3)")).toBe("Older Kids");
    expect(await scalar("SELECT name FROM member_roles WHERE id = (SELECT role_id FROM users WHERE id = 4)")).toBe("Younger Kids");
    expect((await rows("SELECT substr(birthday, 6) AS month_day FROM users ORDER BY id")).map((row) => row.month_day)).toEqual([
      "10-20",
      "05-17",
      "11-23",
      "01-09",
      "06-01",
    ]);
  });

  it("gives every seeded member their own avatar and restores it after visitor edits", async () => {
    const expected = [
      "/demo/avatars/Claire.png",
      "/demo/avatars/Jamie.png",
      "/demo/avatars/Brianna.png",
      "/demo/avatars/William.png",
      "/demo/avatars/Frances.png",
    ];
    await reset();
    expect((await rows("SELECT photo_url FROM users ORDER BY id")).map((row) => row.photo_url)).toEqual(expected);

    db.raw.exec("UPDATE users SET photo_url = 'clan/1/visitor-upload.jpg' WHERE id = 2");
    db.raw.exec("UPDATE users SET photo_url = NULL WHERE id = 5");
    await reset();
    expect((await rows("SELECT photo_url FROM users ORDER BY id")).map((row) => row.photo_url)).toEqual(expected);
  });

  it("seeds age-appropriate chores with history and adult review", async () => {
    await reset();
    const monday = mondayOf();
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE clan_id = 1")).toBe(24);
    expect(await count("SELECT COUNT(*) AS c FROM task_assignees WHERE clan_id = 1")).toBe(27);
    for (const userId of [1, 2, 3, 4, 5]) {
      expect(await count(`SELECT COUNT(*) AS c FROM task_assignees WHERE user_id = ${userId}`)).toBeGreaterThan(0);
    }
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE requires_adult_review = 1 AND id IN (SELECT task_id FROM task_assignees WHERE user_id IN (4, 5))")).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE requires_adult_review = 1 AND id IN (SELECT task_id FROM task_assignees WHERE user_id IN (1, 2, 3))")).toBe(0);
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE substr(due_at, 1, 10) BETWEEN '" + monday + "' AND '" + addDays(monday, 6) + "'")).toBe(24);
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE recurrence_type IS NOT NULL")).toBe(14);
    expect(await count("SELECT COUNT(*) AS c FROM task_occurrences WHERE clan_id = 1 AND completed_at IS NOT NULL")).toBe(4);
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE recurrence_type IS NULL AND substr(due_at, 1, 10) = date('now')")).toBe(10);
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE recurrence_type IS NULL AND substr(due_at, 1, 10) = date('now') AND completed_at IS NOT NULL")).toBe(5);
    for (const userId of [1, 2, 3, 4, 5]) {
      const dueToday = `FROM tasks t JOIN task_assignees ta ON ta.task_id = t.id AND ta.clan_id = t.clan_id WHERE t.clan_id = 1 AND ta.user_id = ${userId} AND t.recurrence_type IS NULL AND substr(t.due_at, 1, 10) = date('now')`;
      expect(await count(`SELECT COUNT(*) AS c ${dueToday}`)).toBe(2);
      expect(await count(`SELECT COUNT(*) AS c ${dueToday} AND t.completed_at IS NOT NULL`)).toBe(1);
      expect(await count(`SELECT COUNT(*) AS c ${dueToday} AND t.completed_at IS NULL`)).toBe(1);
    }
  });

  it("seeds separate store shopping lists", async () => {
    await reset();
    expect((await rows("SELECT name FROM lists ORDER BY id")).map((row) => row.name)).toEqual([
      "Walmart",
      "Costco",
      "Target",
      "CVS",
    ]);
    for (const listId of [1, 2, 3, 4]) {
      expect(await count(`SELECT COUNT(*) AS c FROM list_items WHERE list_id = ${listId}`)).toBeGreaterThanOrEqual(5);
    }
    expect(await count("SELECT COUNT(*) AS c FROM list_items WHERE text = 'Ground turkey'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS c FROM list_items WHERE text = 'Bandages'")).toBe(1);
    expect(await count("SELECT COUNT(*) AS c FROM list_items WHERE added_by LIKE '% Fraser'")).toBe(0);
    expect(await count("SELECT COUNT(*) AS c FROM list_items WHERE checked = 1")).toBeGreaterThan(0);
    expect(await count("SELECT COUNT(*) AS c FROM list_items WHERE checked = 0")).toBeGreaterThan(0);
  });

  it("seeds a healthy meal plan for the current week", async () => {
    await reset();
    const monday = mondayOf();
    const dates = Array.from({ length: 7 }, (_, index) => addDays(monday, index));
    expect(await count("SELECT COUNT(*) AS c FROM meal_plan WHERE clan_id = 1")).toBe(28);
    expect((await rows("SELECT DISTINCT date FROM meal_plan ORDER BY date")).map((row) => row.date)).toEqual(dates);
    for (const date of dates) {
      for (const slot of ["breakfast", "lunch", "dinner", "snack"]) {
        expect(await count(`SELECT COUNT(*) AS c FROM meal_plan WHERE date = '${date}' AND meal_slot = '${slot}' AND text IS NOT NULL`)).toBe(1);
      }
    }
  });

  it("is repeatable and removes visitor-like edits", async () => {
    await reset();
    const baseline = await snapshot();

    db.raw.exec("UPDATE list_items SET text = 'Visitor cereal', checked = 1 WHERE id = 1");
    db.raw.exec("DELETE FROM tasks WHERE id = 3");
    db.raw.exec("INSERT INTO lists (id, clan_id, name) VALUES (99, 1, 'Visitor List')");

    await reset();
    expect(await scalar("SELECT text FROM list_items WHERE id = 1")).toBe("Whole milk");
    expect(await count("SELECT COUNT(*) AS c FROM tasks WHERE id = 3")).toBe(1);
    expect(await count("SELECT COUNT(*) AS c FROM lists WHERE id = 99")).toBe(0);

    await reset();
    expect(await snapshot()).toEqual(baseline);
  });
});
