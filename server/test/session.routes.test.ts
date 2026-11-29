import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getMePayload, hashPassword, publicUser, verifyCredentials } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import { setSetting } from "../src/core/db.js";
import { issueVerification, signupClan } from "../src/core/signup.js";
import authModule from "../src/modules/auth/index.js";
import { createSecurity, getDb, getScope, respond } from "../src/web/helpers.js";
import { initSecurity, security } from "../src/web/security.js";
import { signSession, verifySession } from "../src/web/session.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-session-secret";

describe("session tenant binding", () => {
  let db: TestDatabase;
  let app: Hono;
  let adaId: number;
  let graceId: number;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));

    await db.db.insert(s.clans).values({ id: 2, name: "Second" }).run();
    const [ada] = await db.db
      .insert(s.users)
      .values({
        clanId: 1,
        name: "Ada",
        email: "ada@example.test",
        passwordHash: await hashPassword("secret"),
        loginEnabled: true,
      })
      .returning()
      .all();
    const [grace] = await db.db
      .insert(s.users)
      .values({
        clanId: 2,
        name: "Grace",
        email: "grace@example.test",
        passwordHash: await hashPassword("secret"),
        loginEnabled: true,
      })
      .returning()
      .all();
    adaId = ada!.id!;
    graceId = grace!.id!;

    app = new Hono();
    app.post("/api/auth/login", (c) =>
      respond(c, async () => {
        const body = await c.req.json();
        const user = await verifyCredentials(getDb(c), body.email, body.password);
        await security().setSession(c, user.id, user.clan_id ?? 1);
        return publicUser(user);
      })
    );
    app.get("/api/me", security().authenticated, (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        const user = await scope.db.select().from(s.users).where(eq(s.users.id, scope.user.id)).get();
        if (!user) throw new Error("User not found");
        return getMePayload(scope.db, user, scope.clanId);
      })
    );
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

  it("binds global email login to the account's own clan", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "GRACE@example.test", password: "secret" }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.name).toBe("Grace");
    expect(body).not.toHaveProperty("clan_slug");
    const cookie = res.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(cookie.match(/clanboard_session=([^;]+)/)?.[1] ?? "");
    expect(await verifySession(SECRET, token)).toMatchObject({ userId: graceId, clanId: 2 });
  });

  it("rejects unknown emails and display names without a clan-specific 404", async () => {
    for (const email of ["missing@example.test", "Grace", "Ada"]) {
      const res = await app.request("/api/auth/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email, password: "secret" }),
      });
      expect(res.status).toBe(401);
      expect(await res.json()).not.toMatchObject({ error: "Clan not found" });
    }
  });

  it("ignores a slug field in the login body", async () => {
    const res = await app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "ada@example.test",
        password: "secret",
        slug: "second",
      }),
    });
    expect(res.status).toBe(200);
    const cookie = res.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(cookie.match(/clanboard_session=([^;]+)/)?.[1] ?? "");
    expect(await verifySession(SECRET, token)).toMatchObject({ userId: adaId, clanId: 1 });
  });

  it("omits clan_slug from the /me payload", async () => {
    await setSetting(db.db, "speech_rate", "1.25", 1);
    const token = await signSession(SECRET, { userId: adaId, clanId: 1 });
    const res = await app.request("/api/me", {
      headers: { cookie: `clanboard_session=${token}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({ id: adaId, clan_id: 1, speech_rate: 1.25 });
    expect(body).not.toHaveProperty("clan_slug");
  });

  it("keeps the seeded user in the default clan", async () => {
    const rows = await db.db.select().from(s.users).where(eq(s.users.id, adaId)).all();
    expect(rows[0].clanId).toBe(1);
  });
});

describe("email verification handoff", () => {
  let db: TestDatabase;
  let app: Hono;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));
    app = new Hono();
    app.route("/api/auth", authModule.app);
  });

  afterAll(async () => {
    await db.close();
  });

  it("verifies from the email link without a session and signs in the clan owner", async () => {
    const result = await signupClan(db.db, {
      clan_name: "Verified",
      billing_email: "owner@example.test",
      admin_name: "Ada",
      password: "S3cret!pass",
    });
    await db.db
      .update(s.billingIdentities)
      .set({ email: "billing@example.test" })
      .where(eq(s.billingIdentities.id, result.billing.id))
      .run();
    const verification = await issueVerification(db.db, "billing@example.test");

    const res = await app.request("/api/auth/signup/verify", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: verification.token }),
    });

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({
      ok: true,
      clanId: result.clan.id,
      email: "billing@example.test",
    });
    const cookie = res.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(cookie.match(/clanboard_session=([^;]+)/)?.[1] ?? "");
    expect(token).not.toBe("");
    expect(await verifySession(SECRET, token)).toMatchObject({
      userId: result.admin.id,
      clanId: result.clan.id,
    });
  });
});
