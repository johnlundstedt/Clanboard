import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  assertSlugAvailable,
  getClanById,
  normalizeSlug,
  resolveClanBySlug,
  setClanName,
  validateSlug,
} from "../src/core/clans.js";
import { clans } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

describe.each([
  ["sqlite", makeSqliteDatabase],
  ["d1", makeD1Database],
] as const)("clan slug rules (%s)", (name, makeDatabase) => {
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

  it("rejects invalid and reserved slugs", async () => {
    expect(normalizeSlug("Bad_Slug")).toBeNull();
    expect(normalizeSlug("ab")).toBeNull();
    expect(normalizeSlug("admin")).toBeNull();
    expect(normalizeSlug("  Smiths  ")).toBe("smiths");
    expect(() => validateSlug("api")).toThrow(/Invalid clan slug/);
    await expect(assertSlugAvailable(db.db, "Bad_Slug")).rejects.toMatchObject({ status: 400 });
    await expect(assertSlugAvailable(db.db, "www")).rejects.toMatchObject({ status: 400 });
  });

  it("rejects duplicate slugs but allows the same clan to keep its own", async () => {
    await expect(assertSlugAvailable(db.db, "smiths")).rejects.toMatchObject({ status: 409 });
    await expect(assertSlugAvailable(db.db, "smiths", 2)).resolves.toBe("smiths");
    await expect(assertSlugAvailable(db.db, "new-clan")).resolves.toBe("new-clan");
  });

  it("changes the display name without changing the URL slug", async () => {
    await setClanName(db.db, 2, "The Smith Family");
    expect((await getClanById(db.db, 2))?.name).toBe("The Smith Family");
    const resolved = await resolveClanBySlug(db.db, "smiths");
    expect(resolved).toMatchObject({ id: 2, slug: "smiths", name: "The Smith Family" });
  });
});
