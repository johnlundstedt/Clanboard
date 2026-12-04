import { Miniflare } from "miniflare";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { applyDemoReset } from "../src/core/demo-reset.js";

const mocks = vi.hoisted(() => ({ runModuleJobs: vi.fn(async () => {}) }));

vi.mock("../src/modules/registry.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/modules/registry.js")>();
  return { ...actual, runModuleJobs: mocks.runModuleJobs };
});

import worker from "../src/worker.js";

let miniflare: Miniflare;
let env: any;

function scheduledController(cron: string): any {
  return { cron, scheduledTime: Date.now(), noRetry: vi.fn(), retry: vi.fn() };
}

async function insertVisitorClan(): Promise<void> {
  await env.CLANBOARD.prepare(
    "INSERT INTO clans (name, operational_status, billing_status) VALUES (?, ?, ?)"
  )
    .bind("Visitor", "active", "active")
    .run();
}

async function clanNames(): Promise<string[]> {
  const result = await env.CLANBOARD.prepare("SELECT name FROM clans ORDER BY id").all();
  return result.results.map((row: any) => row.name);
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
    SESSION_SECRET: "worker-demo-scheduled-test-secret",
    SITE_URL: "https://demo.clanboard.app",
    DEMO_MODE: "true",
    DEMO_RESET_ENABLED: "true",
    DEMO_RESET_CRON: "0 */6 * * *",
    ADMIN_NAME: "Admin",
    ADMIN_PASSWORD: "WorkerDemoPass1!",
  };
  await worker.fetch(new Request("https://demo.test/api/modules"), env);
});

afterAll(async () => {
  await miniflare.dispose();
});

beforeEach(async () => {
  mocks.runModuleJobs.mockClear();
  await applyDemoReset(env.CLANBOARD);
});

it("restores the demo baseline on the configured six-hour cron", async () => {
  await insertVisitorClan();
  await worker.scheduled(scheduledController("0 */6 * * *"), env);
  expect(await clanNames()).toEqual(["Fraser"]);
  expect(mocks.runModuleJobs).not.toHaveBeenCalled();
});

it("runs module jobs without resetting on the frequent demo cron", async () => {
  await insertVisitorClan();
  await worker.scheduled(scheduledController("*/15 * * * *"), env);
  expect(await clanNames()).toEqual(["Fraser", "Visitor"]);
  expect(mocks.runModuleJobs).toHaveBeenCalledTimes(1);
});

it("runs module jobs without resetting outside demo mode", async () => {
  const productionEnv = {
    ...env,
    DEMO_MODE: undefined,
    DEMO_RESET_ENABLED: undefined,
    DEMO_RESET_CRON: undefined,
  };
  await insertVisitorClan();
  await worker.scheduled(scheduledController("0 */6 * * *"), productionEnv);
  expect(await clanNames()).toEqual(["Fraser", "Visitor"]);
  expect(mocks.runModuleJobs).toHaveBeenCalledTimes(1);
});
