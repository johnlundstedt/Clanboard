import { afterAll, describe, expect, it } from "vitest";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { Hono } from "hono";
import { initContainerDb, getContainerDb } from "../src/core/container-db.js";
import { createSecurity, getDb, getScope } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import { clans, users } from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "scope-test-secret";

describe("request scope", () => {
  let scoped: TestDatabase;
  let global: TestDatabase;

  afterAll(async () => {
    await scoped.close();
    await global.close();
  });

  it("uses the validated scope db instead of the global db", async () => {
    scoped = await makeSqliteDatabase();
    global = await makeSqliteDatabase();
    initContainerDb(global.db);
    const security = createSecurity(scoped.db, SECRET);
    initSecurity(security);

    await scoped.db.insert(clans).values({ id: 2, slug: "smiths", name: "Smiths" }).run();
    const [user] = await scoped.db
      .insert(users)
      .values({ clanId: 2, name: "Ada", loginEnabled: true })
      .returning();
    const token = await signSession(SECRET, { userId: user.id, clanId: 2 });

    const app = new Hono();
    app.get("/api/scope", security.authenticated, (c) => {
      const scope = getScope(c);
      const db = getDb(c);
      return c.json({
        clanId: scope.clanId,
        userId: scope.user.id,
        scoped: db === scoped.db,
        global: db === getContainerDb(),
      });
    });

    const res = await app.request("/api/scope", {
      headers: { cookie: `clanboard_session=${token}` },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      clanId: 2,
      userId: user.id,
      scoped: true,
      global: false,
    });
  });

  it("keeps module adapters off the global db binding", async () => {
    const root = join(process.cwd(), "src", "modules");
    const dirs = (await readdir(root, { withFileTypes: true }))
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(root, entry.name, "index.js"));

    expect(dirs.length).toBeGreaterThan(0);
    for (const file of dirs) {
      const source = await readFile(file, "utf8");
      expect(source, file).not.toMatch(/\bcontainerDb\b/);
      expect(source, file).not.toMatch(/\brequireCap\s*\(/);
      expect(source, file).toMatch(/\bgetDb\s*\(/);
    }
  });
});
