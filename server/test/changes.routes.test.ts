import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { hashPassword } from "../src/core/auth.js";
import { changeLog, type ChangesSnapshot } from "../src/core/changes.js";
import { initContainerDb } from "../src/core/container-db.js";
import { createSecurity, getScope } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-changes-secret";

describe("changes poll tenant binding", () => {
  let db: TestDatabase;
  let securityLayer: ReturnType<typeof createSecurity>;
  let app: Hono;
  let alphaCookie: string;
  let betaCookie: string;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    securityLayer = createSecurity(db.db, SECRET);
    initSecurity(securityLayer);
    changeLog.begin();

    await db.db.insert(s.clans).values({ id: 2, slug: "second", name: "Second" }).run();
    const [ada] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Ada", passwordHash: await hashPassword("secret"), loginEnabled: true })
      .returning()
      .all();
    const [grace] = await db.db
      .insert(s.users)
      .values({ clanId: 2, name: "Grace", passwordHash: await hashPassword("secret"), loginEnabled: true })
      .returning()
      .all();

    const alphaToken = await signSession(SECRET, { userId: ada!.id!, clanId: 1 });
    const betaToken = await signSession(SECRET, { userId: grace!.id!, clanId: 2 });
    alphaCookie = `clanboard_session=${alphaToken}`;
    betaCookie = `clanboard_session=${betaToken}`;

    app = new Hono();
    app.get("/api/changes", securityLayer.authenticated, (c) => {
      const sinceRaw = c.req.query("since");
      const epochRaw = c.req.query("epoch");
      return c.json(
        changeLog.snapshot(
          {
            since: sinceRaw === undefined ? undefined : Number(sinceRaw),
            sinceEpoch: epochRaw === undefined ? undefined : Number(epochRaw),
          },
          getScope(c).clanId
        )
      );
    });
  });

  afterAll(async () => {
    await db.close();
  });

  it("does not advance one clan's cursor for another clan's change", async () => {
    const alpha = (await (
      await app.request("/api/changes", { headers: { cookie: alphaCookie } })
    ).json()) as ChangesSnapshot;
    const beta = (await (
      await app.request("/api/changes", { headers: { cookie: betaCookie } })
    ).json()) as ChangesSnapshot;

    changeLog.record("tasks", 2);

    const alphaPoll = (await (
      await app.request(`/api/changes?since=${alpha.rev}&epoch=${alpha.epoch}`, {
        headers: { cookie: alphaCookie },
      })
    ).json()) as ChangesSnapshot;
    expect(alphaPoll.tables).toEqual([]);
    expect(alphaPoll.rev).toBe(alpha.rev);

    const betaPoll = (await (
      await app.request(`/api/changes?since=${beta.rev}&epoch=${beta.epoch}`, {
        headers: { cookie: betaCookie },
      })
    ).json()) as ChangesSnapshot;
    expect(betaPoll.tables).toContain("tasks");
    expect(betaPoll.rev).toBeGreaterThan(beta.rev);
  });
});
