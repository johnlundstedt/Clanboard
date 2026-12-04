import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { hashPassword } from "../src/core/auth.js";
import {
  endOperatorImpersonation,
  startOperatorImpersonation,
} from "../src/core/operator-impersonation.js";
import { initContainerDb } from "../src/core/container-db.js";
import { createSecurity, requireWritableClan } from "../src/web/helpers.js";
import {
  impersonationCookieName,
  sessionCookieName,
  signImpersonationSession,
  signSession,
} from "../src/web/session.js";
import { auditEntries, billingIdentities, clans, instanceOperators, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "impersonation-test-secret";
const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`operator impersonation (${backend.name})`, () => {
    let db: TestDatabase;
    let operatorId: number;
    let adminId: number;
    let userToken: string;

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
      await db.db
        .insert(clans)
        .values([
          { id: 2, name: "Smiths" },
          { id: 3, name: "Others" },
        ])
        .run();
      await db.db
        .insert(billingIdentities)
        .values({
          email: "billing@smiths.test",
          clanId: 2,
          verifiedAt: "2026-01-01T00:00:00.000Z",
        })
        .run();
      const [operator] = await db.db
        .insert(instanceOperators)
        .values({ username: "sysop", passwordHash: hashPassword("Strong!Pass1") })
        .returning()
        .all();
      const [admin] = await db.db
        .insert(users)
        .values({
          clanId: 2,
          name: "Ada",
          email: "ada@smiths.test",
          isAdmin: true,
          loginEnabled: true,
          passwordHash: hashPassword("Strong!Pass1"),
        })
        .returning()
        .all();
      const [foreign] = await db.db
        .insert(users)
        .values({ clanId: 3, name: "Foreign", isAdmin: true })
        .returning()
        .all();
      await db.db
        .insert(users)
        .values({ clanId: 2, name: "No Login", email: "nolg@smiths.test", isAdmin: true })
        .run();
      operatorId = operator.id;
      adminId = admin.id;
      initContainerDb(db.db);
      userToken = await signSession(SECRET, { userId: admin.id, clanId: 2 });
      void foreign;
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

    it("starts an audited, short-lived, read-only support view", async () => {
      const result = await startOperatorImpersonation(db.db, 2, operatorId, {
        reason: "support ticket 42",
      });

      expect(result.session).toMatchObject({
        operatorId,
        clanId: 2,
        userId: adminId,
        readOnly: true,
      });
      expect(result.impersonation).toMatchObject({
        active: true,
        read_only: true,
        operator_id: operatorId,
        clan_id: 2,
        user_id: adminId,
      });
      expect(result.clan).toEqual({ id: 2, name: "Smiths" });

      const audit = await db.db.select().from(auditEntries).all();
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({
        clanId: 2,
        actorType: "operator",
        actorId: operatorId,
        action: "operator.impersonation_start",
        targetType: "user",
        targetId: adminId,
        reason: "support ticket 42",
      });
      expect(JSON.parse(audit[0].newValues ?? "{}")).toMatchObject({
        session_id: result.session.id,
        read_only: true,
        user_id: adminId,
        clan_id: 2,
      });

      const app = makeApp();
      const cookie = `${impersonationCookieName}=${await signImpersonationSession(SECRET, result.session)}`;
      const read = await app.request("/read", { headers: { cookie } });
      const exported = await app.request("/export", { headers: { cookie } });
      const write = await app.request("/write", { method: "POST", headers: { cookie } });
      expect(read.status).toBe(200);
      expect(exported.status).toBe(200);
      expect(write.status).toBe(403);
      expect((await write.json()) as { read_only?: boolean }).toMatchObject({ read_only: true });
    });

    it("rejects invalid targets and missing reasons", async () => {
      await expect(
        startOperatorImpersonation(db.db, 2, operatorId, { reason: "  " })
      ).rejects.toMatchObject({ status: 400 });

      const foreign = await db.db.select().from(users).where(eq(users.name, "Foreign")).get();
      await expect(
        startOperatorImpersonation(db.db, 2, operatorId, {
          reason: "cross clan",
          userId: foreign!.id,
        })
      ).rejects.toMatchObject({ status: 404 });

      const noLogin = await db.db.select().from(users).where(eq(users.name, "No Login")).get();
      await expect(
        startOperatorImpersonation(db.db, 2, operatorId, {
          reason: "not login capable",
          userId: noLogin!.id,
        })
      ).rejects.toMatchObject({ status: 404 });

      await db.db
        .update(clans)
        .set({ operationalStatus: "disabled" })
        .where(eq(clans.id, 2))
        .run();
      await expect(
        startOperatorImpersonation(db.db, 2, operatorId, { reason: "disabled" })
      ).rejects.toMatchObject({ status: 403 });
      expect(await db.db.select().from(auditEntries).all()).toEqual([]);
    });

    it("ends expired support access without disturbing normal operator access", async () => {
      const result = await startOperatorImpersonation(db.db, 2, operatorId, {
        reason: "support ticket 43",
      });
      const expired = {
        ...result.session,
        exp: Date.now() - 1000,
      };
      const cookie = `${impersonationCookieName}=${await signImpersonationSession(SECRET, expired)}; ${sessionCookieName}=${userToken}`;

      const app = makeApp();
      const denied = await app.request("/read", { headers: { cookie } });
      expect(denied.status).toBe(401);
      expect((await denied.json()) as { impersonation_expired?: boolean }).toMatchObject({
        impersonation_expired: true,
      });

      const normal = await app.request("/read", {
        headers: { cookie: `${sessionCookieName}=${userToken}` },
      });
      expect(normal.status).toBe(200);
      await expect(
        endOperatorImpersonation(db.db, operatorId, result.session, { reason: "finished" })
      ).resolves.toBeUndefined();
      const actions = (await db.db.select().from(auditEntries).all()).map((a) => a.action);
      expect(actions).toEqual(["operator.impersonation_start", "operator.impersonation_end"]);
    });
  });
}
