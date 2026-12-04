import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { getMePayload, hashPassword, publicUser, verifyCredentials } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import { setSetting } from "../src/core/db.js";
import { resetRateLimits } from "../src/core/abuse.js";
import { initEmailConfig } from "../src/core/email.js";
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

describe("signup email handoff and first-login activation", () => {
  let db: TestDatabase;
  let app: Hono;
  let sent: Array<{ to: string; subject: string; text: string }>;

  function temporaryPassword(text: string): string {
    return /Your temporary password is:\s*\n\s*\n\s+(\S+)/.exec(text)?.[1] ?? "";
  }

  async function signupRequest() {
    return app.request("/api/auth/signup", {
      method: "POST",
      headers: { "content-type": "application/json", "cf-connecting-ip": "203.0.113.9" },
      body: JSON.stringify({
        clan_name: "Verified",
        billing_email: "owner@example.test",
        admin_name: "Ada",
      }),
    });
  }

  async function loginRequest(password: string) {
    return app.request("/api/auth/login", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email: "owner@example.test", password }),
    });
  }

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));
    app = new Hono();
    app.route("/api/auth", authModule.app);
  });

  beforeEach(async () => {
    await db.reset();
    sent = [];
    initEmailConfig({ resendApiKey: null });
    await setSetting(db.db, "resend_api_key", "re_test", 1);
    resetRateLimits();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body?: string }) => {
        sent.push(JSON.parse(init?.body ?? "{}") as { to: string; subject: string; text: string });
        return { ok: true } as Response;
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    initEmailConfig({ resendApiKey: null });
  });

  afterAll(async () => {
    await db.close();
  });

  it("mails both messages and does not create a session on signup", async () => {
    const res = await signupRequest();
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.ok).toBe(true);
    expect(body).not.toHaveProperty("temporaryPassword");
    expect(body).not.toHaveProperty("temporary_password");
    expect(body).not.toHaveProperty("password");
    expect(res.headers.get("set-cookie") ?? "").toBe("");

    expect(sent.map((message) => message.subject)).toEqual([
      "Welcome to Clanboard!",
      "Your Clanboard temporary password",
    ]);
    const password = temporaryPassword(sent[1].text);
    expect(password).toBeTruthy();
    const user = await verifyCredentials(db.db, "owner@example.test", password);
    expect(user.must_change_password).toBe(true);
  });

  it("does not expose verification endpoints", async () => {
    for (const path of ["/api/auth/signup/resend", "/api/auth/signup/verify"]) {
      const res = await app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: "owner@example.test", token: "unused" }),
      });
      expect(res.status).toBe(404);
    }
  });

  it("fails before writing when email sending is not configured", async () => {
    await db.db.delete(s.settings).where(eq(s.settings.key, "resend_api_key")).run();
    const before = await db.db.select().from(s.clans).all();

    const res = await signupRequest();

    expect(res.status).toBe(400);
    expect(res.headers.get("set-cookie") ?? "").toBe("");
    expect(sent).toEqual([]);
    expect(await db.db.select().from(s.clans).all()).toEqual(before);
  });

  it("activates the clan only after a correct first login and issues a session", async () => {
    await signupRequest();
    const password = temporaryPassword(sent[1].text);
    const owner = await db.db.select().from(s.users).where(eq(s.users.email, "owner@example.test")).get();

    const wrong = await loginRequest("not-the-temp-password");
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get("set-cookie") ?? "").toBe("");
    const pending = (await db.db.select().from(s.billingIdentities).get())!;
    expect(pending.verifiedAt).toBeNull();

    const res = await loginRequest(password);
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ id: owner?.id, must_change_password: true });
    const cookie = res.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(cookie.match(/clanboard_session=([^;]+)/)?.[1] ?? "");
    expect(await verifySession(SECRET, token)).toMatchObject({
      userId: owner?.id,
      clanId: owner?.clanId,
    });

    const identity = (await db.db.select().from(s.billingIdentities).get())!;
    expect(identity.verifiedAt).toBeTruthy();
    expect(identity.trialStartedAt).toBe(identity.verifiedAt);
    expect(Date.parse(identity.trialEndsAt!)).toBeGreaterThan(Date.now());
  });

  it("does not create a session when first-login activation fails", async () => {
    await signupRequest();
    const password = temporaryPassword(sent[1].text);
    const failingDb = new Proxy(db.db, {
      get(target, prop) {
        if (prop === "transaction") {
          return (fn: (tx: unknown) => void) =>
            (target as any).transaction((tx: unknown) =>
              fn(
                new Proxy(tx as object, {
                  get(txTarget, txProp) {
                    if (txProp === "update") {
                      return (table: unknown) => {
                        if (table === s.billingIdentities) {
                          return { set: () => { throw new Error("activation failed"); } };
                        }
                        return (txTarget as any).update(table);
                      };
                    }
                    const value = Reflect.get(txTarget, txProp, txTarget);
                    return typeof value === "function" ? value.bind(txTarget) : value;
                  },
                })
              )
            );
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    initContainerDb(failingDb as any);
    try {
      const res = await loginRequest(password);
      expect(res.status).toBe(500);
      expect(res.headers.get("set-cookie") ?? "").toBe("");
      const identity = (await db.db.select().from(s.billingIdentities).get())!;
      expect(identity.verifiedAt).toBeNull();
    } finally {
      initContainerDb(db.db);
    }
  });
});
