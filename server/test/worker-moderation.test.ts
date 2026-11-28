import { afterAll, beforeAll, expect, it } from "vitest";
import { Miniflare } from "miniflare";
import worker from "../src/worker.js";

let miniflare: Miniflare;
let env: any;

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
    SESSION_SECRET: "worker-entry-test-secret",
    ADMIN_NAME: "Admin",
    ADMIN_PASSWORD: "WorkerPass1!",
    MODERATION_ENABLED: "1",
  };
});

afterAll(async () => {
  await miniflare.dispose();
});

function post(path: string, body: unknown): Request {
  return new Request(`https://worker.test${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

it("boots moderation routes through the Worker entry", async () => {
  const response = await worker.fetch(
    post("/api/moderation-public/check", { field: "admin_name", value: "D4MN" }),
    env
  );
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    allowed: false,
    field: "admin_name",
    code: "content_moderation.blocked",
  });

  const policy = await worker.fetch(
    new Request("https://worker.test/api/moderation-policy/policy"),
    env
  );
  expect(policy.status).toBe(401);
});
