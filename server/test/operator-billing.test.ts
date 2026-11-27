import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { initConfig } from "../src/core/config.js";
import {
  operatorCancelSubscription,
  operatorReconcileBilling,
  operatorRefund,
} from "../src/core/operator-billing.js";
import { signupClan } from "../src/core/signup.js";
import { auditEntries, billingIdentities, clans, instanceOperators } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const now = "2026-01-02T03:04:05.000Z";
const details = {
  clan_name: "Smiths",
  slug: "smiths",
  billing_email: "owner@example.com",
  admin_name: "Ada",
  password: "Strong!Pass1",
};

function stripeFetch(result: Record<string, unknown>) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return { ok: true, json: async () => result } as Response;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`operator billing actions (${backend.name})`, () => {
    let db: TestDatabase;

    beforeAll(async () => {
      db = await backend.make();
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      initConfig({
        STRIPE_SECRET_KEY: "sk_test_secret",
        STRIPE_PRICE_MONTHLY: "price_monthly",
        STRIPE_PRICE_YEARLY: "price_yearly",
      });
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

    afterEach(() => {
      initConfig({});
    });

    async function setup() {
      const signup = await signupClan(db.db, details);
      await db.db
        .update(billingIdentities)
        .set({
          verifiedAt: now,
          stripeCustomerId: "cus_test_1",
          stripeSubscriptionId: "sub_test_1",
          billingPlan: "monthly",
        })
        .where(eq(billingIdentities.clanId, signup.clan.id))
        .run();
      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .get();
      if (!operator) throw new Error("operator fixture missing");
      return { clanId: signup.clan.id, admin: signup.admin, operator };
    }

    it("issues a refund against the provider and writes an audited operator action", async () => {
      const { clanId, operator } = await setup();
      const { calls, fetchImpl } = stripeFetch({ id: "re_test_1", status: "succeeded" });

      const refund = await operatorRefund(db.db, clanId, {
        operatorId: operator.id,
        reason: "customer requested refund",
        paymentIntentId: "pi_test_1",
        fetchImpl,
        now,
      });

      expect(refund).toEqual({ id: "re_test_1", status: "succeeded" });
      expect(calls[0].url).toBe("https://api.stripe.com/v1/refunds");
      expect(calls[0].init.method).toBe("POST");
      expect((calls[0].init.body as URLSearchParams).get("payment_intent")).toBe("pi_test_1");
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit).toMatchObject({
        clanId,
        actorType: "operator",
        actorId: operator.id,
        action: "operator.refund",
        reason: "customer requested refund",
        targetType: "billing",
        createdAt: now,
      });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({
        refund_id: "re_test_1",
        payment_intent_id: "pi_test_1",
      });
    });

    it("cancels the provider subscription and forces local billing state to canceled", async () => {
      const { clanId, operator } = await setup();
      const { calls, fetchImpl } = stripeFetch({ id: "sub_test_1", status: "canceled" });

      const result = await operatorCancelSubscription(db.db, clanId, {
        operatorId: operator.id,
        reason: "support closure",
        fetchImpl,
        now,
      });

      expect(result).toEqual({ id: "sub_test_1", status: "canceled" });
      expect(calls[0].url).toBe("https://api.stripe.com/v1/subscriptions/sub_test_1");
      expect(await db.db.select().from(clans).where(eq(clans.id, clanId)).get()).toMatchObject({
        billingStatus: "canceled",
        billingStatusChangedAt: now,
      });
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit!.action).toBe("operator.cancel_subscription");
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({ billing_status: "trialing" });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({ billing_status: "canceled" });
    });

    it("reconciles stored state with the provider after missed webhooks", async () => {
      const { clanId, operator } = await setup();
      await db.db
        .update(clans)
        .set({ billingStatus: "past_due", billingStatusChangedAt: now })
        .where(eq(clans.id, clanId))
        .run();
      const { calls, fetchImpl } = stripeFetch({
        id: "sub_test_1",
        object: "subscription",
        customer: "cus_test_1",
        status: "active",
        current_period_end: 1800000000,
        items: { data: [{ price: { id: "price_monthly" } }] },
      });

      const result = await operatorReconcileBilling(db.db, clanId, {
        operatorId: operator.id,
        reason: "webhook outage",
        fetchImpl,
        now,
      });

      expect(result).toEqual({ status: "active", plan: "monthly" });
      expect(calls[0].url).toBe("https://api.stripe.com/v1/subscriptions/sub_test_1");
      expect(calls[0].init.method).toBe("GET");
      expect(await db.db.select().from(clans).where(eq(clans.id, clanId)).get()).toMatchObject({
        billingStatus: "active",
        billingStatusChangedAt: now,
      });
      expect(await db.db.select().from(billingIdentities).where(eq(billingIdentities.clanId, clanId)).get()).toMatchObject({
        billingPlan: "monthly",
        currentPeriodEnd: new Date(1800000000 * 1000).toISOString(),
      });
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit!.action).toBe("operator.reconcile_billing");
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({ billing_status: "past_due" });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({ billing_status: "active" });
    });

    it("refuses clan admins and does not call Stripe or write an audit entry", async () => {
      const { clanId, admin } = await setup();
      const { calls, fetchImpl } = stripeFetch({ id: "re_should_not_happen" });

      await expect(
        operatorRefund(db.db, clanId, {
          operatorId: admin.id + 1000,
          reason: "attempted escalation",
          paymentIntentId: "pi_test_1",
          fetchImpl,
          now,
        })
      ).rejects.toMatchObject({ status: 403 });
      expect(calls).toHaveLength(0);
      expect(await db.db.select().from(auditEntries).all()).toHaveLength(0);
    });
  });
}
