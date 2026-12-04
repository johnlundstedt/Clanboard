import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword, verifyCredentials } from "../src/core/auth.js";
import worker from "../src/worker.js";
import { clans, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const env = {} as Parameters<typeof worker.fetch>[1];

describe("legacy clan URLs", () => {
  it("returns 404 for get and head requests under /c/", async () => {
    for (const path of [
      "/c/smiths/login",
      "/c/smiths/kiosk/pair",
      "/c/nope/login",
      "/c/Bad_Slug/login",
    ]) {
      const response = await worker.fetch(new Request(`https://worker.test${path}`), env);
      expect(response.status).toBe(404);
      const head = await worker.fetch(
        new Request(`https://worker.test${path}`, { method: "HEAD" }),
        env
      );
      expect(head.status).toBe(404);
    }
  });
});

describe.each([
  ["sqlite", makeSqliteDatabase],
  ["d1", makeD1Database],
] as const)("global email entry (%s)", (name, makeDatabase) => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await makeDatabase();
    await db.reset();
    await db.db.insert(clans).values({ id: 2, name: "Smiths" }).run();
  });

  afterAll(async () => {
    await db.close();
    if (name === "d1") await closeD1();
  });

  it("resolves credentials globally by email across clans", async () => {
    const passwordHash = hashPassword("secret");
    await db.db
      .insert(users)
      .values([
        { clanId: 1, name: "Same", email: "one@example.com", passwordHash, loginEnabled: true },
        { clanId: 2, name: "Same", email: "two@example.com", passwordHash, loginEnabled: true },
      ])
      .run();

    expect((await verifyCredentials(db.db, "one@example.com", "secret")).clan_id).toBe(1);
    expect((await verifyCredentials(db.db, "two@example.com", "secret")).clan_id).toBe(2);
  });

  it("rejects credentials for an unknown email", async () => {
    await expect(verifyCredentials(db.db, "unknown@example.com", "secret")).rejects.toMatchObject({
      status: 401,
    });
  });
});
