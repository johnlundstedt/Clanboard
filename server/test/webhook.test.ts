import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { getClanAccess, readOnlyMessage } from "../src/core/clan-status.js";
import { signupClan } from "../src/core/signup.js";
import {
  processStripeEvent,
  verifyStripeSignature,
  type StripeEvent,
} from "../src/core/webhook.js";
import { auditEntries, billingEvents, billingIdentities, clans } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const secret = "whsec_test_secret";
const processedAt = "2026-01-02T03:04:05.000Z";

async function signature(payload: string, timestamp: number): Promise<string> {
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const bytes = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${timestamp}.${payload}`)
  );
  const hex = Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${timestamp},v1=${hex}`;
}

afterAll(async () => {
  await closeD1();
});

describe("Stripe webhook signatures", () => {
  it("accepts valid signatures and rejects tampered or stale payloads", async () => {
    const payload = JSON.stringify({ id: "evt_1", type: "checkout.session.completed" });
    const now = Math.floor(Date.now() / 1000);
    expect(await verifyStripeSignature(await signature(payload, now), payload, secret, now)).toBe(true);
    expect(await verifyStripeSignature(await signature(payload, now), `${payload} `, secret, now)).toBe(false);
    expect(await verifyStripeSignature(await signature(payload, now - 1000), payload, secret, now)).toBe(false);
    expect(await verifyStripeSignature("t=1,v1=bad", payload, secret, now)).toBe(false);
  });
});

for (const backend of backends) {
  describe(`Stripe webhook processing (${backend.name})`, () => {
    let db: TestDatabase;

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
    });

    const details = {
      clan_name: "Smiths",
      slug: "smiths",
      billing_email: "owner@example.com",
      admin_name: "Ada",
      password: "Strong!Pass1",
    };

    it("processes an event once and never duplicates state changes or audits", async () => {
      const signup = await signupClan(db.db, details);
      await db.db
        .update(billingIdentities)
        .set({ verifiedAt: processedAt })
        .where(eq(billingIdentities.clanId, signup.clan.id));
      const event: StripeEvent = {
        id: "evt_checkout_1",
        type: "checkout.session.completed",
        data: {
          object: {
            client_reference_id: `clan:${signup.clan.id}`,
            customer: "cus_test_1",
            subscription: "sub_test_1",
            metadata: { clan_id: String(signup.clan.id), plan: "monthly" },
          },
        },
      };

      expect(await processStripeEvent(db.db, event, processedAt)).toEqual({
        duplicate: false,
        clanId: signup.clan.id,
        status: "active",
      });
      expect(await processStripeEvent(db.db, event, processedAt)).toEqual({ duplicate: true });

      const clan = await db.db.select().from(clans).where(eq(clans.id, signup.clan.id)).get();
      expect(clan).toMatchObject({ billingStatus: "active", billingStatusChangedAt: processedAt });
      const identity = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.clanId, signup.clan.id))
        .get();
      expect(identity).toMatchObject({
        stripeCustomerId: "cus_test_1",
        stripeSubscriptionId: "sub_test_1",
        billingPlan: "monthly",
      });
      expect(await db.db.select().from(billingEvents).all()).toHaveLength(1);
      expect(await db.db.select().from(auditEntries).all()).toHaveLength(1);

      const recovered: StripeEvent = {
        id: "evt_payment_success_1",
        type: "invoice.payment_succeeded",
        data: { object: { customer: "cus_test_1", status: "paid" } },
      };
      expect(await processStripeEvent(db.db, recovered, processedAt)).toMatchObject({
        duplicate: false,
        status: "active",
      });
      expect(await getClanAccess(db.db, signup.clan.id)).toMatchObject({
        billingStatus: "active",
        readOnly: false,
      });

      const update: StripeEvent = {
        id: "evt_subscription_1",
        type: "customer.subscription.updated",
        data: {
          object: {
            id: "sub_test_1",
            customer: "cus_test_1",
            status: "past_due",
            current_period_end: 1800000000,
            items: { data: [{ price: { id: "price_yearly" } }] },
          },
        },
      };
      expect(await processStripeEvent(db.db, update, processedAt)).toMatchObject({
        duplicate: false,
        status: "past_due",
      });
      const blocked = await getClanAccess(db.db, signup.clan.id);
      expect(blocked).toMatchObject({
        billingStatus: "past_due",
        readOnly: true,
        readOnlyReason: "billing_status",
      });
      expect(readOnlyMessage(blocked)).toContain("Billing requires attention");

      const canceled: StripeEvent = {
        id: "evt_canceled_1",
        type: "customer.subscription.deleted",
        data: { object: { id: "sub_test_1", customer: "cus_test_1", status: "canceled" } },
      };
      expect(await processStripeEvent(db.db, canceled, processedAt)).toMatchObject({
        duplicate: false,
        status: "canceled",
      });
      expect(await getClanAccess(db.db, signup.clan.id)).toMatchObject({
        billingStatus: "canceled",
        readOnly: true,
        readOnlyReason: "billing_status",
      });

      const trialing: StripeEvent = {
        id: "evt_trialing_1",
        type: "customer.subscription.updated",
        data: { object: { id: "sub_test_1", customer: "cus_test_1", status: "trialing" } },
      };
      expect(await processStripeEvent(db.db, trialing, processedAt)).toMatchObject({
        duplicate: false,
        status: "trialing",
      });
      expect(await getClanAccess(db.db, signup.clan.id)).toMatchObject({
        billingStatus: "trialing",
        readOnly: false,
      });
      expect(await db.db.select().from(auditEntries).all()).toHaveLength(5);
    });
  });
}
