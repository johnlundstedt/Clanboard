import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { getMePayload } from "../src/core/auth.js";
import { getClanAccess } from "../src/core/clan-status.js";
import { initConfig } from "../src/core/config.js";
import { ONBOARDING_BACKFILL_SETTING, ensureTenantSchema } from "../src/core/tenant-migration.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

describe("upgrade onboarding smoke", () => {
  let db: TestDatabase;

  beforeAll(async () => {
    initConfig({
      SESSION_SECRET: "test-session-secret",
      SOCIAL_GOOGLE_CLIENT_ID: "smoke-google-client",
      SOCIAL_GOOGLE_CLIENT_SECRET: "smoke-google-secret",
      SOCIAL_GOOGLE_CALLBACK_URL: "https://app.test/api/auth/social/google/callback",
      SOCIAL_GOOGLE_ISSUER: "https://smoke-social.test/issuer",
      SOCIAL_GOOGLE_AUTHORIZATION_URL: "https://smoke-social.test/issuer/authorize",
      SOCIAL_GOOGLE_TOKEN_URL: "https://smoke-social.test/token",
      SOCIAL_GOOGLE_JWKS_URL: "https://smoke-social.test/jwks",
    });
    db = await makeSqliteDatabase();
    await db.reset();
  });

  afterAll(async () => {
    await db.close();
  });

  it("makes pending clans writable, preserves trials, and suppresses the wizard", async () => {
    await db.db
      .delete(s.settings)
      .where(and(eq(s.settings.clanId, 1), eq(s.settings.key, ONBOARDING_BACKFILL_SETTING)))
      .run();
    await db.db.update(s.clans).set({ onboardingCompletedAt: null }).where(eq(s.clans.id, 1)).run();
    await db.db.insert(s.clans).values({ id: 2, name: "Verified Clan" }).run();
    await db.db
      .update(s.clans)
      .set({ onboardingCompletedAt: null })
      .where(eq(s.clans.id, 2))
      .run();
    await db.db
      .insert(s.billingIdentities)
      .values([
        { email: "pending@smoke.test", clanId: 1 },
        {
          email: "verified@smoke.test",
          clanId: 2,
          verifiedAt: "2026-01-01 00:00:00",
          trialStartedAt: "2026-01-01 00:00:00",
          trialEndsAt: "2026-01-31 00:00:00",
        },
      ])
      .run();
    const [pendingOwner] = await db.db
      .insert(s.users)
      .values({
        clanId: 1,
        name: "Pending Owner",
        email: "pending@smoke.test",
        isAdmin: true,
        loginEnabled: true,
      })
      .returning()
      .all();
    const [verifiedOwner] = await db.db
      .insert(s.users)
      .values({
        clanId: 2,
        name: "Verified Owner",
        email: "verified@smoke.test",
        isAdmin: true,
        loginEnabled: true,
      })
      .returning()
      .all();

    await ensureTenantSchema(db.raw);

    const pending = await db.db
      .select()
      .from(s.billingIdentities)
      .where(eq(s.billingIdentities.email, "pending@smoke.test"))
      .get();
    const verified = await db.db
      .select()
      .from(s.billingIdentities)
      .where(eq(s.billingIdentities.email, "verified@smoke.test"))
      .get();
    expect(pending?.verifiedAt).toBeTruthy();
    expect(pending?.trialStartedAt).toBeTruthy();
    expect(pending?.trialEndsAt).toBeTruthy();
    expect(pending?.trialEndsAt! > pending?.trialStartedAt!).toBe(true);
    expect(verified).toMatchObject({
      verifiedAt: "2026-01-01 00:00:00",
      trialStartedAt: "2026-01-01 00:00:00",
      trialEndsAt: "2026-01-31 00:00:00",
    });

    const pendingAccess = await getClanAccess(db.db, 1);
    expect(pendingAccess).toMatchObject({ disabled: false, readOnly: false });
    expect((await getMePayload(db.db, pendingOwner, 1)).onboarding_required).toBe(false);
    expect((await getMePayload(db.db, verifiedOwner, 2)).onboarding_required).toBe(false);

    const completed = await db.db.select().from(s.clans).orderBy(s.clans.id).all();
    expect(completed.every((clan) => !!clan.onboardingCompletedAt)).toBe(true);

    await ensureTenantSchema(db.raw);
    const replayed = await db.db.select().from(s.clans).orderBy(s.clans.id).all();
    expect(replayed.map((clan) => clan.onboardingCompletedAt)).toEqual(
      completed.map((clan) => clan.onboardingCompletedAt)
    );
  });
});
