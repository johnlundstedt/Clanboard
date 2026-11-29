import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  assertBillingAdmin,
  createBillingPortalSession,
  createCheckoutSession,
} from "../src/core/billing.js";
import { initConfig } from "../src/core/config.js";
import { resolveClanPrice, setDefaultPricing } from "../src/core/pricing.js";
import { signupClan } from "../src/core/signup.js";
import { billingIdentities, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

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
  describe(`billing entry points (${backend.name})`, () => {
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
    });

    afterEach(() => {
      initConfig({});
    });

    const details = {
      clan_name: "Smiths",
      billing_email: "owner@example.com",
      admin_name: "Ada",
      password: "Strong!Pass1",
    };

    it("creates a checkout session with the configured price and refreshes the plan price", async () => {
      const signup = await signupClan(db.db, details);
      await setDefaultPricing(db.db, { monthly: 1500, yearly: 15000 });
      const { calls, fetchImpl } = stripeFetch({
        id: "cs_test_1",
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
      });

      const session = await createCheckoutSession(db.db, signup.clan.id, {
        plan: "monthly",
        successUrl: "https://clanboard.app/billing/success",
        cancelUrl: "https://clanboard.app/billing",
        fetchImpl,
      });

      expect(session).toEqual({
        id: "cs_test_1",
        url: "https://checkout.stripe.com/c/pay/cs_test_1",
        plan: "monthly",
      });
      expect(calls).toHaveLength(1);
      expect(calls[0].url).toBe("https://api.stripe.com/v1/checkout/sessions");
      expect((calls[0].init.headers as Record<string, string>).Authorization).toBe(
        "Bearer sk_test_secret"
      );
      const body = calls[0].init.body as URLSearchParams;
      expect(body.get("line_items[0][price]")).toBe("price_monthly");
      expect(body.get("client_reference_id")).toBe(`clan:${signup.clan.id}`);
      expect(body.get("success_url")).toBe("https://clanboard.app/billing/success");
      expect(body.get("cancel_url")).toBe("https://clanboard.app/billing");
      expect(body.toString()).not.toContain("/c/");
      expect(JSON.stringify(session)).not.toContain("sk_test_secret");
      expect(await resolveClanPrice(db.db, signup.clan.id, "monthly")).toMatchObject({
        amount: 1500,
      });
    });

    it("creates a portal session from the linked Stripe customer", async () => {
      const signup = await signupClan(db.db, details);
      await db.db
        .update(billingIdentities)
        .set({ stripeCustomerId: "cus_test_1" })
        .where(eq(billingIdentities.clanId, signup.clan.id))
        .run();
      const { calls, fetchImpl } = stripeFetch({
        id: "bps_test_1",
        url: "https://billing.stripe.com/p/session/test",
      });

      const session = await createBillingPortalSession(db.db, signup.clan.id, {
        returnUrl: "https://clanboard.app/billing",
        fetchImpl,
      });
      expect(session).toEqual({
        id: "bps_test_1",
        url: "https://billing.stripe.com/p/session/test",
      });
      const body = calls[0].init.body as URLSearchParams;
      expect(body.get("customer")).toBe("cus_test_1");
      expect(body.get("return_url")).toBe("https://clanboard.app/billing");
      expect(body.toString()).not.toContain("/c/");
    });

    it("rejects non-admins, missing configuration, and missing customers", async () => {
      const signup = await signupClan(db.db, details);
      const member = await db.db
        .insert(users)
        .values({
          clanId: signup.clan.id,
          name: "Member",
          email: "member@example.com",
          loginEnabled: true,
        })
        .returning()
        .get();
      await expect(
        assertBillingAdmin(db.db, signup.clan.id, member.id)
      ).rejects.toMatchObject({ status: 403 });

      initConfig({});
      const { fetchImpl } = stripeFetch({ id: "x", url: "https://example.test" });
      await expect(
        createCheckoutSession(db.db, signup.clan.id, {
          plan: "monthly",
          successUrl: "https://example.test/success",
          cancelUrl: "https://example.test/cancel",
          fetchImpl,
        })
      ).rejects.toMatchObject({ status: 400 });

      initConfig({
        STRIPE_SECRET_KEY: "sk_test_secret",
        STRIPE_PRICE_MONTHLY: "price_monthly",
      });
      await expect(
        createBillingPortalSession(db.db, signup.clan.id, {
          returnUrl: "https://example.test/billing",
          fetchImpl,
        })
      ).rejects.toMatchObject({ status: 400 });
    });
  });
}
