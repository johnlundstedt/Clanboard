import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getBillingSummary } from "../src/core/billing.js";
import { initConfig } from "../src/core/config.js";
import { getOperatorBillingSummary } from "../src/core/operator-billing.js";
import { signupClan } from "../src/core/signup.js";
import {
  billingIdentities,
  clans,
  instanceOperators,
} from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const now = "2026-01-02T03:04:05.000Z";
const details = {
  clan_name: "Smiths",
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
  describe(`billing screens (${backend.name})`, () => {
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
        STRIPE_WEBHOOK_SECRET: "whsec_test_secret",
        STRIPE_PRICE_MONTHLY: "price_monthly",
        STRIPE_PRICE_YEARLY: "price_yearly",
      });
      if (backend.name === "d1") {
        await closeD1();
        db = await backend.make();
      } else {
        await db.reset();
      }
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
          stripeCustomerId: "cus_screen_1",
          stripeSubscriptionId: "sub_screen_1",
          billingPlan: "yearly",
          currentPeriodEnd: now,
        })
        .where(eq(billingIdentities.clanId, signup.clan.id))
        .run();
      await db.db
        .update(clans)
        .set({
          billingStatus: "active",
          statusReason: "support note",
          currency: "usd",
          priceMonthly: 1500,
          priceYearly: 15000,
          priceOverridden: true,
        })
        .where(eq(clans.id, signup.clan.id))
        .run();
      await db.db
        .insert(instanceOperators)
        .values({ username: "sysop", passwordHash: "hash", createdAt: now })
        .run();
      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .get();
      if (!operator) throw new Error("operator fixture missing");
      return { clanId: signup.clan.id, operator };
    }

    const invoices = {
      data: [
        {
          id: "in_screen_1",
          number: "INV-0001",
          status: "paid",
          total: 15000,
          currency: "usd",
          hosted_invoice_url: "https://invoice.example/in_screen_1",
          created: 1767225600,
        },
      ],
    };

    it("returns admin billing data with invoices and no provider secrets", async () => {
      const { clanId } = await setup();
      const { calls, fetchImpl } = stripeFetch(invoices);

      const summary = await getBillingSummary(db.db, clanId, { fetchImpl });

      expect(summary).toMatchObject({
        plan: "yearly",
        status: "active",
        status_reason: "support note",
        verified: true,
        price_overridden: true,
        prices: {
          monthly: { amount: 1500, currency: "usd" },
          yearly: { amount: 15000, currency: "usd" },
        },
      });
      expect(summary.invoices).toMatchObject([
        { id: "in_screen_1", number: "INV-0001", status: "paid", amount: 15000 },
      ]);
      expect(calls[0].url).toBe(
        "https://api.stripe.com/v1/invoices?customer=cus_screen_1&limit=10"
      );
      expect(calls[0].init.method).toBe("GET");
      expect(JSON.stringify(summary)).not.toContain("sk_test_secret");
      expect(JSON.stringify(summary)).not.toContain("whsec_test_secret");
    });

    it("returns operator billing context with owner and provider ids but no secrets", async () => {
      const { clanId, operator } = await setup();
      const { fetchImpl } = stripeFetch(invoices);

      const summary = await getOperatorBillingSummary(db.db, clanId, {
        operatorId: operator.id,
        fetchImpl,
      });

      expect(summary).toMatchObject({
        clan: { id: clanId, name: "Smiths" },
        owner: { name: "Ada", email: "owner@example.com" },
        support_note: "support note",
        provider_ids: { customer_id: "cus_screen_1", subscription_id: "sub_screen_1" },
      });
      expect(summary.invoices).toHaveLength(1);
      expect(summary.clan).not.toHaveProperty("slug");
      expect(JSON.stringify(summary)).not.toContain("sk_test_secret");
      expect(JSON.stringify(summary)).not.toContain("whsec_test_secret");
    });
  });
}
