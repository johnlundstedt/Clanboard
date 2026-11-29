import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import type { AuthUserRow } from "../src/core/auth.js";
import { activateSocialSignIn, socialSessionData } from "../src/core/social-auth.js";
import { billingIdentities, clans, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`social activation (${backend.name})`, () => {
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

    async function seed(isAdmin: boolean) {
      const clan = await db.db
        .insert(clans)
        .values({ name: "Social", billingStatus: "unverified" })
        .returning()
        .get();
      const billing = await db.db
        .insert(billingIdentities)
        .values({ email: "owner@example.com", clanId: clan.id })
        .returning()
        .get();
      const user = await db.db
        .insert(users)
        .values({
          clanId: clan.id,
          name: "Owner",
          email: "owner@example.com",
          isAdmin,
          loginEnabled: true,
          passwordHash: null,
          mustChangePassword: true,
        })
        .returning()
        .get();
      const authUser: AuthUserRow = {
        id: user.id,
        clan_id: user.clanId,
        name: user.name,
        email: user.email,
        is_admin: user.isAdmin,
        is_kiosk: user.isKiosk,
        system_account: user.systemAccount,
        password_hash: user.passwordHash,
        login_enabled: user.loginEnabled,
        must_change_password: user.mustChangePassword,
      };
      return { clan, billing, user, authUser };
    }

    it("starts trial once, keeps onboarding pending, and skips forced password change", async () => {
      const { clan, billing, user, authUser } = await seed(true);
      const activated = await activateSocialSignIn(db.db, authUser);
      expect(activated.must_change_password).toBe(false);
      expect(socialSessionData(activated)).toEqual({ userId: user.id, clanId: clan.id });

      const afterFirst = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, billing.id))
        .get();
      expect(afterFirst?.verifiedAt).toBeTruthy();
      expect(afterFirst?.trialStartedAt).toBeTruthy();
      expect(afterFirst?.trialEndsAt).toBeTruthy();
      const clanAfterFirst = await db.db.select().from(clans).where(eq(clans.id, clan.id)).get();
      expect(clanAfterFirst?.billingStatus).toBe("trialing");
      expect(clanAfterFirst?.onboardingCompletedAt).toBeNull();

      const storedUser = await db.db.select().from(users).where(eq(users.id, user.id)).get();
      expect(storedUser?.mustChangePassword).toBe(false);

      await activateSocialSignIn(db.db, activated);
      const afterSecond = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, billing.id))
        .get();
      expect(afterSecond?.verifiedAt).toBe(afterFirst?.verifiedAt);
      expect(afterSecond?.trialStartedAt).toBe(afterFirst?.trialStartedAt);
      expect(afterSecond?.trialEndsAt).toBe(afterFirst?.trialEndsAt);
    });

    it("does not activate for non-owners", async () => {
      const { billing, authUser } = await seed(false);
      await activateSocialSignIn(db.db, authUser);
      const after = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, billing.id))
        .get();
      expect(after?.verifiedAt).toBeNull();
      expect(after?.trialStartedAt).toBeNull();
    });
  });
}
