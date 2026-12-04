import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { initConfig } from "../src/core/config.js";
import { initContainerDb } from "../src/core/container-db.js";
import operatorModule from "../src/modules/operator/index.js";
import { clans, instanceOperators } from "../src/schema.js";
import { createSecurity } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signOperatorSession } from "../src/web/session.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-operator-detail-secret";

describe("operator clan detail route", () => {
  let db: TestDatabase;
  let app: Hono;
  let cookie: string;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initConfig({});
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));

    await db.db.insert(clans).values({ id: 7, name: "Alpha" }).run();
    await db.db
      .insert(instanceOperators)
      .values({ id: 5, username: "sysop", passwordHash: "hash" })
      .run();

    const token = await signOperatorSession(SECRET, { operatorId: 5 });
    cookie = `clanboard_operator_session=${token}`;

    app = new Hono();
    app.route("/operator", operatorModule.app);
  });

  afterAll(async () => {
    await db.close();
  });

  it("uses the operator session and requested clan id", async () => {
    const res = await app.request("/operator/clans/7", { headers: { cookie } });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ clan: { id: 7, name: "Alpha" } });
  });
});
