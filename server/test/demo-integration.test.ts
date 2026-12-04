import { Miniflare } from "miniflare";
import { afterAll, beforeAll, expect, it } from "vitest";
import { applyDemoReset } from "../src/core/demo-reset.js";
import worker from "../src/worker.js";

let miniflare: Miniflare;
let env: any;

function mondayOf(date = new Date()): string {
  const day = (date.getUTCDay() + 6) % 7;
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - day)
  )
    .toISOString()
    .slice(0, 10);
}

async function api(path: string, cookie?: string): Promise<any> {
  const response = await worker.fetch(
    new Request(`https://demo.test${path}`, {
      headers: cookie ? { cookie, "x-timezone": "UTC" } : { "x-timezone": "UTC" },
    }),
    env
  );
  expect(response.status).toBe(200);
  return response.json();
}

beforeAll(async () => {
  miniflare = new Miniflare({
    modules: true,
    script: `export default { fetch() { return new Response("ok"); } }`,
    d1Persist: false,
    d1Databases: ["CLANBOARD"],
    r2Buckets: ["UPLOADS"],
  });
  env = {
    CLANBOARD: await miniflare.getD1Database("CLANBOARD"),
    UPLOADS: await miniflare.getR2Bucket("UPLOADS"),
    ASSETS: { fetch: async () => new Response("asset") },
    SESSION_SECRET: "demo-integration-test-secret",
    SITE_URL: "https://demo.clanboard.app",
    DEMO_MODE: "true",
    DEMO_RESET_ENABLED: "true",
    DEMO_RESET_CRON: "0 */6 * * *",
    ADMIN_NAME: "Admin",
    ADMIN_PASSWORD: "IntegrationPass1!",
  };
  await worker.fetch(new Request("https://demo.test/api/modules"), env);
  await applyDemoReset(env.CLANBOARD);
});

afterAll(async () => {
  await miniflare.dispose();
});

it("signs in to the seeded Fraser dashboard with the published demo credentials", async () => {
  const login = await worker.fetch(
    new Request("https://demo.test/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "demo@clanboard.app", password: "Demo1234!" }),
    }),
    env
  );
  expect(login.status).toBe(200);
  const user = await login.json();
  expect(user).toMatchObject({ email: "demo@clanboard.app", name: "Claire", is_admin: true });
  const setCookie = login.headers.get("set-cookie");
  expect(setCookie).toBeTruthy();
  const sessionCookie = setCookie!.match(/clanboard_session=[^;,]+/)?.[0];
  expect(sessionCookie).toBeTruthy();
  const cookie = sessionCookie!;

  const settings = await api("/api/admin/settings", cookie);
  expect(settings.clan_name).toBe("Fraser");
  const me = await api("/api/auth/me", cookie);
  expect(me.clan_name).toBe("Fraser");
  expect(me).not.toHaveProperty("family_name");

  const dashboard = await api("/api/dashboard", cookie);
  expect(dashboard.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(["breakfast", "lunch", "dinner", "snack"].every((slot) => dashboard.todayMeals[slot])).toBe(true);

  const tasks = await api("/api/tasks", cookie);
  expect(tasks).toHaveLength(24);
  expect(tasks.some((task: any) => task.name === "Unload the dishwasher")).toBe(true);
  expect(tasks.find((task: any) => task.name === "Unload the dishwasher").assignees.map((a: any) => a.name)).toEqual(["Claire", "Jamie"]);
  const dueToday = tasks.filter((task: any) => !task.recurrence_type && task.due_at === dashboard.date);
  expect(dueToday).toHaveLength(10);
  expect(dueToday.filter((task: any) => task.completed_at)).toHaveLength(5);
  expect(dueToday.filter((task: any) => !task.completed_at)).toHaveLength(5);

  const lists = await api("/api/lists", cookie);
  expect(lists.map((list: any) => list.name)).toEqual(["Walmart", "Costco", "Target", "CVS"]);
  expect(lists.every((list: any) => list.items.length > 0)).toBe(true);

  const week = await api(`/api/meal-plan/week?start=${mondayOf()}`, cookie);
  expect(week.entries).toHaveLength(28);
  expect(new Set(week.entries.map((entry: any) => entry.date)).size).toBe(7);
  for (const slot of ["breakfast", "lunch", "dinner", "snack"]) {
    expect(week.entries.some((entry: any) => entry.meal_slot === slot)).toBe(true);
  }
});
