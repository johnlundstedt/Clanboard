import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  applyPlanChangePricing,
  clearClanPricingOverride,
  getClanPricing,
  getPricingConfig,
  resolveClanPrice,
  setClanPricingOverride,
  setDefaultPricing,
} from "../src/core/pricing.js";
import { signupClan } from "../src/core/signup.js";
import { pricingConfig } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`pricing snapshots (${backend.name})`, () => {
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

    it("snapshots the current default pricing for new clans", async () => {
      await setDefaultPricing(db.db, { currency: "EUR", monthly: 999, yearly: 9999 });
      const result = await signupClan(db.db, details);

      expect(await getClanPricing(db.db, result.clan.id)).toEqual({
        currency: "eur",
        monthly: 999,
        yearly: 9999,
        overridden: false,
      });
    });

    it("keeps existing clan prices when the default changes", async () => {
      const first = await signupClan(db.db, details);
      await setDefaultPricing(db.db, { monthly: 2222, yearly: 22222 });
      const second = await signupClan(db.db, {
        ...details,
        clan_name: "Jones",
        slug: "jones",
        billing_email: "other@example.com",
        admin_name: "Grace",
      });

      expect(await getClanPricing(db.db, first.clan.id)).toMatchObject({
        monthly: 1200,
        yearly: 12000,
      });
      expect(await getClanPricing(db.db, second.clan.id)).toMatchObject({
        monthly: 2222,
        yearly: 22222,
      });
    });

    it("overrides only one clan and applies defaults on the next plan change", async () => {
      const first = await signupClan(db.db, details);
      const second = await signupClan(db.db, {
        ...details,
        clan_name: "Jones",
        slug: "jones",
        billing_email: "other@example.com",
        admin_name: "Grace",
      });

      await setClanPricingOverride(db.db, first.clan.id, { monthly: 500, yearly: 5000 });
      expect(await resolveClanPrice(db.db, first.clan.id, "monthly")).toMatchObject({
        amount: 500,
        overridden: true,
      });
      expect(await resolveClanPrice(db.db, second.clan.id, "monthly")).toMatchObject({
        amount: 1200,
        overridden: false,
      });

      await setDefaultPricing(db.db, { monthly: 1500, yearly: 15000 });
      expect(await resolveClanPrice(db.db, first.clan.id, "monthly")).toMatchObject({
        amount: 500,
      });

      await clearClanPricingOverride(db.db, first.clan.id);
      expect(await resolveClanPrice(db.db, first.clan.id, "monthly")).toMatchObject({
        amount: 500,
        overridden: false,
      });
      await applyPlanChangePricing(db.db, first.clan.id, "monthly");
      expect(await resolveClanPrice(db.db, first.clan.id, "monthly")).toMatchObject({
        amount: 1500,
        overridden: false,
      });
    });

    it("validates pricing input", async () => {
      await expect(setDefaultPricing(db.db, { monthly: 0 })).rejects.toMatchObject({ status: 400 });
      await expect(setDefaultPricing(db.db, { currency: "dollars" })).rejects.toMatchObject({
        status: 400,
      });
      expect(await getPricingConfig(db.db)).toEqual({ currency: "usd", monthly: 1200, yearly: 12000 });
      expect(await db.db.select().from(pricingConfig).where(eq(pricingConfig.id, 1)).all()).toHaveLength(1);
    });
  });
}
