import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { initConfig } from "../src/core/config.js";
import {
  getOperatorClanDetail,
  listOperatorClans,
} from "../src/core/operator-portfolio.js";
import { signupClan } from "../src/core/signup.js";
import { billingIdentities, clans, instanceOperators, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const now = "2026-01-02T03:04:05.000Z";

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`operator portfolio (${backend.name})`, () => {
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
      await db.db
        .insert(instanceOperators)
        .values({ username: "sysop", passwordHash: "hash", createdAt: now })
        .run();
    });

    async function setup() {
      const alpha = await signupClan(db.db, {
        clan_name: "Alpha",
        billing_email: "alpha@example.com",
        admin_name: "Alice",
        password: "Strong!Pass1",
      });
      const gamma = await signupClan(db.db, {
        clan_name: "Gamma",
        billing_email: "gamma@example.com",
        admin_name: "Gina",
        password: "Strong!Pass1",
      });
      await db.db
        .insert(users)
        .values({
          clanId: alpha.clan.id,
          name: "Helper",
          email: "helper@alpha.test",
          loginEnabled: true,
        })
        .run();
      await db.db
        .update(clans)
        .set({ billingStatus: "active", statusReason: "healthy", billingStatusChangedAt: now })
        .where(eq(clans.id, alpha.clan.id))
        .run();
      await db.db
        .update(billingIdentities)
        .set({ verifiedAt: now, billingPlan: "monthly" })
        .where(eq(billingIdentities.clanId, alpha.clan.id))
        .run();
      await db.db
        .update(clans)
        .set({ billingStatus: "canceled", statusReason: "support hold", billingStatusChangedAt: now })
        .where(eq(clans.id, gamma.clan.id))
        .run();
      await db.db
        .update(billingIdentities)
        .set({ verifiedAt: now, billingPlan: "yearly" })
        .where(eq(billingIdentities.clanId, gamma.clan.id))
        .run();
      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .get();
      if (!operator) throw new Error("operator fixture missing");
      return { alpha, gamma, operator };
    }

    it("lists clans across the instance with owner, plan, status, usage, and support notes", async () => {
      const { operator } = await setup();

      const rows = await listOperatorClans(db.db, operator.id);

      expect(rows.map((row) => row.name)).toEqual(["My Clan", "Alpha", "Gamma"]);
      expect(rows.every((row) => !("slug" in row))).toBe(true);
      expect(rows).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            name: "Alpha",
            owner: expect.objectContaining({ name: "Alice", email: "alpha@example.com" }),
            billing_status: "active",
            plan: "monthly",
            support_note: "healthy",
            usage: expect.objectContaining({ members: 2, memberQuota: 10 }),
          }),
          expect.objectContaining({
            name: "Gamma",
            billing_status: "canceled",
            plan: "yearly",
            support_note: "support hold",
          }),
        ])
      );
    });

    it("filters by clan name, owner, billing email, member email, status, and plan", async () => {
      const { alpha, operator } = await setup();
      await db.db
        .update(billingIdentities)
        .set({ email: "billing-alpha@example.com" })
        .where(eq(billingIdentities.clanId, alpha.clan.id))
        .run();

      for (const query of [
        "gamma",
        "Alpha",
        "billing-alpha@example.com",
        "alpha@example.com",
        "Alice",
        "helper@alpha.test",
      ]) {
        const expectedName = query === "gamma" ? "Gamma" : "Alpha";
        expect(await listOperatorClans(db.db, operator.id, { query })).toMatchObject([
          { name: expectedName },
        ]);
      }
      expect(await listOperatorClans(db.db, operator.id, { status: "canceled" })).toMatchObject([
        { name: "Gamma" },
      ]);
      expect(await listOperatorClans(db.db, operator.id, { plan: "monthly" })).toMatchObject([
        { name: "Alpha" },
      ]);
    });

    it("returns a single-clan detail view with billing and usage", async () => {
      const { alpha, operator } = await setup();

      const detail = await getOperatorClanDetail(db.db, operator.id, alpha.clan.id);

      expect(detail).toMatchObject({
        clan: { id: alpha.clan.id, name: "Alpha" },
        status: "active",
        plan: "monthly",
        status_reason: "healthy",
        billing_email: "alpha@example.com",
        verified: true,
        owner: { name: "Alice", email: "alpha@example.com" },
        usage: { members: 2, tasks: 0, lists: 0, calendars: 0 },
      });
    });
  });
}
