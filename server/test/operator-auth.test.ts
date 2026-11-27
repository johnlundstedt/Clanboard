import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { signupClan } from "../src/core/signup.js";
import {
  ensureOperatorBootstrap,
  verifyOperatorCredentials,
} from "../src/core/operators.js";
import { initConfig } from "../src/core/config.js";
import {
  createSecurity,
} from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { requireOperator } from "../src/web/security.js";
import {
  operatorSessionCookieName,
  sessionCookieName,
  signOperatorSession,
  signSession,
} from "../src/web/session.js";
import { instanceOperators, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const details = {
  clan_name: "Smiths",
  slug: "smiths",
  billing_email: "owner@example.com",
  admin_name: "Ada",
  password: "Strong!Pass1",
};

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`operator accounts and guard (${backend.name})`, () => {
    let db: TestDatabase;

    beforeAll(async () => {
      db = await backend.make();
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      initConfig({ OPERATOR_USERNAME: "sysop", OPERATOR_SECRET: "Operator!Secret1" });
      if (backend.name === "d1") {
        await closeD1();
        db = await backend.make();
      } else {
        await db.reset();
      }
    });

    it("bootstraps a hashed operator and verifies only its secret", async () => {
      await ensureOperatorBootstrap(db.db);
      await ensureOperatorBootstrap(db.db);

      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .all();
      expect(operator).toHaveLength(1);
      expect(operator[0].passwordHash).not.toBe("Operator!Secret1");
      expect(await verifyOperatorCredentials(db.db, "sysop", "Operator!Secret1")).toMatchObject({
        username: "sysop",
      });
      expect(await verifyOperatorCredentials(db.db, "sysop", "wrong")).toBeNull();
    });

    it("accepts an operator cookie but rejects a promoted clan admin", async () => {
      await ensureOperatorBootstrap(db.db);
      const signup = await signupClan(db.db, details);
      await db.db
        .update(instanceOperators)
        .set({ passwordHash: "hash" })
        .where(eq(instanceOperators.username, "sysop"))
        .run();
      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .get();
      if (!operator) throw new Error("operator fixture missing");

      const secret = "test_session_secret";
      initSecurity(createSecurity(db.db, secret, false));
      const app = new Hono();
      app.get("/protected", requireOperator, (c) => c.json({ ok: true }));

      const operatorToken = await signOperatorSession(secret, { operatorId: operator.id });
      const operatorResponse = await app.request("/protected", {
        headers: { Cookie: `${operatorSessionCookieName}=${operatorToken}` },
      });
      expect(operatorResponse.status).toBe(200);

      const adminToken = await signSession(secret, {
        userId: signup.admin.id,
        clanId: signup.clan.id,
      });
      const adminResponse = await app.request("/protected", {
        headers: { Cookie: `${sessionCookieName}=${adminToken}` },
      });
      expect(adminResponse.status).toBe(403);

      await db.db
        .update(users)
        .set({ isAdmin: true })
        .where(eq(users.id, signup.admin.id))
        .run();
      const promotedToken = await signSession(secret, {
        userId: signup.admin.id,
        clanId: signup.clan.id,
      });
      const promotedResponse = await app.request("/protected", {
        headers: { Cookie: `${sessionCookieName}=${promotedToken}` },
      });
      expect(promotedResponse.status).toBe(403);
      expect(await verifyOperatorCredentials(db.db, "Ada", details.password)).toBeNull();
    });
  });
}
