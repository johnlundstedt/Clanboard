import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { hashPassword, verifyCredentials } from "../src/core/auth.js";
import { assertClanEnabled, getClanAccess, listWritableClanIds } from "../src/core/clan-status.js";
import { initContainerDb } from "../src/core/container-db.js";
import { createSecurity, requireWritableClan, respond } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession, sessionCookieName } from "../src/web/session.js";
import { billingIdentities, clans, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "clan-status-test-secret";
const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`clan status gates (${backend.name})`, () => {
    let db: TestDatabase;
    let token: string;

    beforeAll(async () => {
      db = await backend.make();
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      if (backend.name === "d1") {
        await closeD1();
        db = await backend.make();
      } else {
        await db.reset();
      }
      await db.db.insert(clans).values({ id: 2, slug: "smiths", name: "Smiths" }).run();
      const [user] = await db.db
        .insert(users)
        .values({
          clanId: 2,
          name: "Ada",
          loginEnabled: true,
          passwordHash: hashPassword("correct-horse"),
        })
        .returning();
      initContainerDb(db.db);
      initSecurity(createSecurity(db.db, SECRET));
      token = await signSession(SECRET, { userId: user.id, clanId: 2 });
    });

    function makeApp() {
      const security = createSecurity(db.db, SECRET);
      const app = new Hono();
      app.use("*", security.authenticated);
      app.use("*", requireWritableClan());
      app.get("/read", (c) => c.json({ ok: true }));
      app.get("/export", (c) => c.json({ export: true }));
      app.post("/write", (c) => c.json({ written: true }));
      return app;
    }

    function headers() {
      return { cookie: `${sessionCookieName}=${token}` };
    }

    it("allows reads and exports but rejects writes while suspended", async () => {
      await db.db
        .update(clans)
        .set({ operationalStatus: "suspended", statusReason: "support hold" })
        .where(eq(clans.id, 2))
        .run();

      const access = await getClanAccess(db.db, 2);
      expect(access.readOnly).toBe(true);
      expect(access.readOnlyReason).toBe("operational_status");

      const app = makeApp();
      const read = await app.request("/read", { headers: headers() });
      const exportRes = await app.request("/export", { headers: headers() });
      const write = await app.request("/write", {
        method: "POST",
        headers: headers(),
      });
      const body = (await write.json()) as { error: string };

      expect(read.status).toBe(200);
      expect(exportRes.status).toBe(200);
      expect(write.status).toBe(403);
      expect(body.error).toContain("read-only");
      expect(body.error).toContain("support hold");
    });

    it("denies disabled clans and restores access after reactivation", async () => {
      await db.db
        .update(clans)
        .set({ operationalStatus: "disabled", statusReason: "investigation" })
        .where(eq(clans.id, 2))
        .run();

      const app = makeApp();
      const denied = await app.request("/read", { headers: headers() });
      expect(denied.status).toBe(403);
      expect((await denied.json()) as { error: string }).toEqual({
        error: "This clan is disabled. Contact an instance operator for access.",
      });

      await db.db
        .update(clans)
        .set({ operationalStatus: "active", statusReason: null })
        .where(eq(clans.id, 2))
        .run();
      const restored = await app.request("/read", { headers: headers() });
      expect(restored.status).toBe(200);
    });

    it("lists only writable clans for scheduled work", async () => {
      await db.db
        .insert(clans)
        .values([
          { id: 3, slug: "suspended", name: "Suspended" },
          { id: 4, slug: "disabled", name: "Disabled" },
          { id: 5, slug: "expired", name: "Expired" },
        ])
        .run();
      await db.db
        .update(clans)
        .set({ operationalStatus: "suspended" })
        .where(eq(clans.id, 3))
        .run();
      await db.db
        .update(clans)
        .set({ operationalStatus: "disabled" })
        .where(eq(clans.id, 4))
        .run();
      await db.db
        .update(clans)
        .set({ billingStatus: "trialing" })
        .where(eq(clans.id, 5))
        .run();
      await db.db
        .insert(billingIdentities)
        .values({
          email: "expired@example.com",
          clanId: 5,
          verifiedAt: new Date().toISOString(),
          trialEndsAt: new Date(Date.now() - 60_000).toISOString(),
        })
        .run();

      const ids = await listWritableClanIds(db.db);
      expect(ids).toContain(2);
      expect(ids).not.toContain(3);
      expect(ids).not.toContain(4);
      expect(ids).not.toContain(5);
    });

    it("allows reads but rejects writes while the billing email is unverified", async () => {
      await db.db
        .insert(billingIdentities)
        .values({ email: "pending@example.com", clanId: 2 })
        .run();

      const access = await getClanAccess(db.db, 2);
      expect(access).toMatchObject({
        verified: false,
        readOnly: true,
        readOnlyReason: "unverified",
      });

      const app = makeApp();
      const read = await app.request("/read", { headers: headers() });
      const write = await app.request("/write", {
        method: "POST",
        headers: headers(),
      });
      const body = (await write.json()) as { error: string };

      expect(read.status).toBe(200);
      expect(write.status).toBe(403);
      expect(body.error).toContain("Verify the clan's billing email");
    });

    it("treats an expired trial as read-only without blocking reads", async () => {
      await db.db
        .update(clans)
        .set({ billingStatus: "trialing" })
        .where(eq(clans.id, 2))
        .run();
      await db.db
        .insert(billingIdentities)
        .values({
          email: "owner@example.com",
          clanId: 2,
          verifiedAt: new Date().toISOString(),
          trialEndsAt: new Date(Date.now() - 60_000).toISOString(),
        })
        .run();

      const access = await getClanAccess(db.db, 2);
      expect(access.trialExpired).toBe(true);
      expect(access.readOnlyReason).toBe("trial_expired");

      const app = makeApp();
      const read = await app.request("/read", { headers: headers() });
      const write = await app.request("/write", {
        method: "POST",
        headers: headers(),
      });
      const body = (await write.json()) as { error: string };

      expect(read.status).toBe(200);
      expect(write.status).toBe(403);
      expect(body.error).toContain("trial has expired");
    });

    it("denies login while disabled and allows it after reactivation", async () => {
      const authApp = new Hono();
      authApp.post("/login", (c) =>
        respond(c, async () => {
          const body = (await c.req.json()) as { name: string; password: string };
          const user = await verifyCredentials(db.db, body.name, body.password, 2);
          await assertClanEnabled(db.db, user.clan_id ?? 1);
          return { ok: true };
        })
      );
      const login = () =>
        authApp.request("/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ name: "Ada", password: "correct-horse" }),
        });

      await db.db
        .update(clans)
        .set({ operationalStatus: "disabled" })
        .where(eq(clans.id, 2))
        .run();
      const denied = await login();
      expect(denied.status).toBe(403);

      await db.db
        .update(clans)
        .set({ operationalStatus: "active" })
        .where(eq(clans.id, 2))
        .run();
      const allowed = await login();
      expect(allowed.status).toBe(200);
    });
  });
}
