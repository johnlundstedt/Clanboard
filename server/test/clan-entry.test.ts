import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { hashPassword, verifyCredentials } from "../src/core/auth.js";
import { resolveEntryClan } from "../src/web/landing.js";
import { signSession } from "../src/web/session.js";
import { clans, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "entry-test-secret";

describe.each([
  ["sqlite", makeSqliteDatabase],
  ["d1", makeD1Database],
] as const)("clan entry resolution (%s)", (name, makeDatabase) => {
  let db: TestDatabase;

  beforeEach(async () => {
    db = await makeDatabase();
    await db.reset();
    await db.db.insert(clans).values({ id: 2, slug: "smiths", name: "Smiths" }).run();
  });

  afterAll(async () => {
    await db.close();
    if (name === "d1") await closeD1();
  });

  it("resolves a known clan slug for the unauthenticated entry", async () => {
    const result = await resolveEntryClan(db.db, "/c/smiths/login", null, SECRET);
    expect(result).toEqual({ status: 200, slug: "smiths", clanId: 2 });
  });

  it("rejects unknown and malformed slugs generically", async () => {
    expect(await resolveEntryClan(db.db, "/c/nope/login", null, SECRET)).toEqual({ status: 404 });
    expect(await resolveEntryClan(db.db, "/c/Bad_Slug/login", null, SECRET)).toEqual({ status: 404 });
    expect(await resolveEntryClan(db.db, "/api/tasks", null, SECRET)).toEqual({ status: 404 });
  });

  it("rejects a URL that conflicts with the signed-in clan", async () => {
    const token = await signSession(SECRET, { userId: 7, clanId: 1 });
    const result = await resolveEntryClan(db.db, "/c/smiths/login", `clanboard_session=${token}`, SECRET);
    expect(result).toEqual({ status: 409 });
  });

  it("allows a URL matching the signed-in clan", async () => {
    const token = await signSession(SECRET, { userId: 7, clanId: 2 });
    const result = await resolveEntryClan(db.db, "/c/smiths/kiosk/pair", `clanboard_session=${token}`, SECRET);
    expect(result).toEqual({ status: 200, slug: "smiths", clanId: 2 });
  });

  it("scopes credential lookup to the resolved clan", async () => {
    const passwordHash = await hashPassword("secret");
    await db.db
      .insert(users)
      .values([
        { clanId: 1, name: "Same", passwordHash, loginEnabled: true },
        { clanId: 2, name: "Same", passwordHash, loginEnabled: true },
      ])
      .run();

    const smiths = await verifyCredentials(db.db, "Same", "secret", 2);
    expect(smiths.clan_id).toBe(2);
    expect((await verifyCredentials(db.db, "Same", "secret", 1)).clan_id).toBe(1);
  });
});
