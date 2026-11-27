import { beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { hashPassword, publicUser, verifyCredentials } from "../src/core/auth.js";
import { resolveClanBySlug } from "../src/core/clans.js";
import { initContainerDb } from "../src/core/container-db.js";
import { getDb, getScope, createSecurity } from "../src/web/helpers.js";
import { initSecurity, security } from "../src/web/security.js";
import { signSession, verifySession } from "../src/web/session.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-session-secret";

describe("session tenant binding", () => {
  let db: TestDatabase;
  let app: Hono;
  let adaId: number;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));

    await db.db.insert(s.clans).values({ id: 2, slug: "second", name: "Second" }).run();
    const [ada] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Ada", passwordHash: await hashPassword("secret"), loginEnabled: true })
      .returning();
    adaId = ada.id;

    app = new Hono();
    app.post("/api/auth/login", async (c) => {
      const body = await c.req.json();
      const database = getDb(c);
      let clanId;
      if (body.slug !== undefined) {
        const clan = await resolveClanBySlug(database, body.slug);
        if (!clan) return c.json({ error: "Clan not found" }, 404);
        clanId = clan.id;
      }
      const user = await verifyCredentials(database, body.name, body.password, clanId);
      await security().setSession(c, user.id, user.clan_id ?? 1);
      return c.json(publicUser(user));
    });
    app.get("/api/scope", createSecurity(db.db, SECRET).authenticated, (c) =>
      c.json({ clanId: getScope(c).clanId, userId: getScope(c).user.id })
    );
  });

  it("signs and verifies a clan-bound token", async () => {
    const token = await signSession(SECRET, { userId: adaId, clanId: 1 });
    const session = await verifySession(SECRET, token);
    expect(session).toMatchObject({ userId: adaId, clanId: 1 });
    expect(await verifySession("different-secret", token)).toBeNull();
  });

  it("rejects a mismatch between session clan and user clan", async () => {
    const token = await signSession(SECRET, { userId: adaId, clanId: 2 });
    const res = await app.request("/api/scope", { headers: { cookie: `clanboard_session=${token}` } });
    expect(res.status).toBe(401);
  });

  it("exposes the validated scope on authenticated routes", async () => {
    const token = await signSession(SECRET, { userId: adaId, clanId: 1 });
    const res = await app.request("/api/scope", { headers: { cookie: `clanboard_session=${token}` } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ clanId: 1, userId: adaId });
  });

  it("binds login to the requested clan slug", async () => {
    const [grace] = await db.db
      .insert(s.users)
      .values({ clanId: 2, name: "Grace", passwordHash: await hashPassword("secret"), loginEnabled: true })
      .returning();

    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Grace", password: "secret", slug: "second" }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(cookie.match(/clanboard_session=([^;]+)/)?.[1] ?? "");
    expect(await verifySession(SECRET, token)).toMatchObject({ userId: grace.id, clanId: 2 });
  });

  it("rejects an unknown login slug without revealing other clans", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "Ada", password: "secret", slug: "unknown-clan" }),
    });
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Clan not found" });
  });

  it("keeps the seeded user in the default clan", async () => {
    const rows = await db.db.select().from(s.users).where(eq(s.users.id, adaId)).all();
    expect(rows[0].clanId).toBe(1);
  });
});
