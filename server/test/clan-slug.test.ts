import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { getClanById, setClanName } from "../src/core/clans.js";
import { clans } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

describe.each([
  ["sqlite", makeSqliteDatabase],
  ["d1", makeD1Database],
] as const)("clan display names (%s)", (name, makeDatabase) => {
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

  it("allows clans to share a display name", async () => {
    await db.db.insert(clans).values({ id: 3, name: "Smiths" }).run();
    const rows = await db.db.select({ id: clans.id, name: clans.name }).from(clans).all();
    expect(rows.filter((row) => row.name === "Smiths").map((row) => row.id)).toEqual([2, 3]);
  });

  it("changes the display name without changing the clan id", async () => {
    await setClanName(db.db, 2, "The Smith Family");
    expect(await getClanById(db.db, 2)).toMatchObject({ id: 2, name: "The Smith Family" });
  });

  it("stores no URL identity on a clan row", async () => {
    const columns = await db.queryAll("PRAGMA table_info(clans)");
    expect(columns.map((column) => String(column.name))).not.toContain("slug");
    const [row] = await db.queryAll("SELECT * FROM clans WHERE id = 2");
    expect(row).not.toHaveProperty("slug");
    expect(row.name).toBe("Smiths");
  });
});
