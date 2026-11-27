import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { initConfig } from "../src/core/config.js";
import {
  operatorSetPricingOverride,
  operatorSetQuotaOverrides,
  operatorSetStatusOverride,
} from "../src/core/operator-overrides.js";
import { getClanPricing } from "../src/core/pricing.js";
import { getClanQuotas } from "../src/core/quotas.js";
import { signupClan } from "../src/core/signup.js";
import { auditEntries, clans, instanceOperators } from "../src/schema.js";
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
  describe(`operator overrides (${backend.name})`, () => {
    let db: TestDatabase;

    beforeAll(async () => {
      db = await backend.make();
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      initConfig({});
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
        slug: "alpha",
        billing_email: "alpha@example.com",
        admin_name: "Alice",
        password: "Strong!Pass1",
      });
      const gamma = await signupClan(db.db, {
        clan_name: "Gamma",
        slug: "gamma",
        billing_email: "gamma@example.com",
        admin_name: "Gina",
        password: "Strong!Pass1",
      });
      await db.db
        .update(clans)
        .set({ billingStatus: "active", billingStatusChangedAt: now })
        .where(eq(clans.id, alpha.clan.id))
        .run();
      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .get();
      if (!operator) throw new Error("operator fixture missing");
      return { alphaId: alpha.clan.id, gammaId: gamma.clan.id, operator };
    }

    it("overrides only the target clan's prices and audits old/new values", async () => {
      const { alphaId, gammaId, operator } = await setup();

      const updated = await operatorSetPricingOverride(db.db, alphaId, {
        operatorId: operator.id,
        reason: "promotional pricing",
        monthly: 2500,
        yearly: 25000,
        now,
      });

      expect(updated).toMatchObject({ monthly: 2500, yearly: 25000, overridden: true });
      expect(await getClanPricing(db.db, alphaId)).toMatchObject({ monthly: 2500, yearly: 25000 });
      expect(await getClanPricing(db.db, gammaId)).toMatchObject({
        monthly: 1200,
        yearly: 12000,
        overridden: false,
      });
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit).toMatchObject({
        clanId: alphaId,
        actorType: "operator",
        actorId: operator.id,
        action: "operator.override_pricing",
        reason: "promotional pricing",
        targetType: "clan",
        createdAt: now,
      });
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({ monthly: 1200, yearly: 12000 });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({ monthly: 2500, yearly: 25000 });
    });

    it("overrides support status without changing billing status", async () => {
      const { alphaId, gammaId, operator } = await setup();

      const updated = await operatorSetStatusOverride(db.db, alphaId, {
        operatorId: operator.id,
        reason: "support investigation",
        operationalStatus: "suspended",
        statusReason: "temporary hold",
        now,
      });

      expect(updated).toEqual({
        operationalStatus: "suspended",
        statusReason: "temporary hold",
        billingStatus: "active",
      });
      expect(await db.db.select().from(clans).where(eq(clans.id, alphaId)).get()).toMatchObject({
        operationalStatus: "suspended",
        statusReason: "temporary hold",
        billingStatus: "active",
        operationalStatusChangedAt: now,
      });
      expect(await db.db.select().from(clans).where(eq(clans.id, gammaId)).get()).toMatchObject({
        operationalStatus: "active",
        billingStatus: "trialing",
      });
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit!.action).toBe("operator.override_status");
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({
        operational_status: "active",
        billing_status: "active",
      });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({
        operational_status: "suspended",
        billing_status: "active",
      });
    });

    it("overrides quotas only for the selected clan and audits effective limits", async () => {
      const { alphaId, gammaId, operator } = await setup();

      const updated = await operatorSetQuotaOverrides(db.db, alphaId, {
        operatorId: operator.id,
        reason: "large household",
        memberQuota: 25,
        calendarQuota: 12,
        now,
      });

      expect(updated).toMatchObject({ members: 25, calendars: 12, uploadBytes: 104857600 });
      expect(await getClanQuotas(db.db, alphaId)).toMatchObject({ members: 25, calendars: 12 });
      expect(await getClanQuotas(db.db, gammaId)).toMatchObject({ members: 10, calendars: 5 });
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit!.action).toBe("operator.override_quotas");
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({
        members: 10,
        calendars: 5,
        upload_bytes: 104857600,
      });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({
        members: 25,
        calendars: 12,
        upload_bytes: 104857600,
      });
    });
  });
}
