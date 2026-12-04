import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initConfig } from "../src/core/config.js";
import { setSetting } from "../src/core/db.js";
import { siteUrl, siteUrlInfo } from "../src/core/email.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

describe("site URL resolution", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
  });

  beforeEach(async () => {
    await db.reset();
    initConfig({});
  });

  afterEach(() => {
    initConfig({});
  });

  afterAll(async () => {
    await db.close();
  });

  it("prefers SITE_URL over the legacy setting", async () => {
    await setSetting(db.db, "site_url", "https://legacy.test", 1);
    initConfig({ SITE_URL: "https://env.test/" });

    expect(await siteUrl(db.db)).toBe("https://env.test");
    expect(await siteUrlInfo(db.db)).toEqual({
      url: "https://env.test",
      source: "environment",
    });
  });

  it("falls back to the legacy setting, then the production origin", async () => {
    expect(await siteUrlInfo(db.db)).toEqual({
      url: "https://clanboard.app",
      source: "default",
    });

    await setSetting(db.db, "site_url", "https://legacy.test/", 1);
    expect(await siteUrlInfo(db.db)).toEqual({
      url: "https://legacy.test",
      source: "settings",
    });
  });
});
