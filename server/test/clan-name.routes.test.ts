import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { getAdminSettings, updateAdminSettings } from "../src/core/admin.js";
import { getMePayload, hashPassword } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import { createSecurity, getScope, readJson, respond } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-clan-name-routes-secret";

// Mirrors how the admin module is mounted: authenticated + requireAdmin in
// front of the Basic Settings routes.
describe("clan name via Basic Settings routes", () => {
  let db: TestDatabase;
  let app: Hono;
  let adminCookie: string;
  let memberCookie: string;
  let memberId: number;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    const securityLayer = createSecurity(db.db, SECRET);
    initSecurity(securityLayer);

    await db.db.insert(s.clans).values({ id: 2, name: "Beta" }).run();
    const passwordHash = await hashPassword("secret");
    const [admin] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Ada", isAdmin: true, passwordHash, loginEnabled: true })
      .returning()
      .all();
    const [member] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Member", passwordHash, loginEnabled: true })
      .returning()
      .all();
    memberId = member!.id!;
    const cookieFor = async (userId: number, clanId: number) =>
      `clanboard_session=${await signSession(SECRET, { userId, clanId })}`;
    adminCookie = await cookieFor(admin!.id!, 1);
    memberCookie = await cookieFor(memberId, 1);

    const routes = new Hono();
    routes.get("/settings", (c) => respond(c, () => getAdminSettings(db.db, getScope(c).clanId)));
    routes.post("/settings", (c) =>
      respond(c, async () => {
        await updateAdminSettings(db.db, await readJson(c), getScope(c).clanId);
        return { ok: true };
      })
    );
    const guarded = new Hono();
    guarded.use("*", securityLayer.authenticated, securityLayer.requireAdmin);
    guarded.route("/", routes);
    app = new Hono();
    app.route("/api/admin", guarded);
  });

  afterAll(async () => {
    await db.close();
  });

  const post = (cookie: string, body: unknown) =>
    app.request("/api/admin/settings", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify(body),
    });

  it("lets an admin rename the clan and every member sees the new name", async () => {
    const res = await post(adminCookie, { clan_name: "Fraser Clan" });
    expect(res.status).toBe(200);

    const settings = await (await app.request("/api/admin/settings", { headers: { cookie: adminCookie } })).json();
    expect(settings).toMatchObject({ clan_name: "Fraser Clan" });

    const [member] = await db.queryAll(`SELECT * FROM users WHERE id = ${memberId}`);
    const me = await getMePayload(db.db, member as any, 1);
    expect(me.clan_name).toBe("Fraser Clan");

    const [other] = await db.queryAll("SELECT name FROM clans WHERE id = 2");
    expect(other.name).toBe("Beta");
  });

  it("denies a non-admin member and leaves the name unchanged", async () => {
    const res = await post(memberCookie, { clan_name: "Hijacked" });
    expect(res.status).toBe(403);
    const [clan] = await db.queryAll("SELECT name FROM clans WHERE id = 1");
    expect(clan.name).toBe("Fraser Clan");
  });
});
