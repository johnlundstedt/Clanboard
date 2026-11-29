import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { createOrRefreshPendingIdentity } from "../src/core/social-identities.js";
import { socialSignupClan } from "../src/core/signup.js";
import {
  billingIdentities,
  clans,
  externalIdentities,
  membersRoles,
  modules,
  users,
} from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const identity = {
  provider: "google" as const,
  subject: "signup-owner",
  email: "owner@example.com",
  emailVerifiedAt: "2026-01-01T00:00:00.000Z",
  name: "Owner",
  photoUrl: null,
};

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`social signup (${backend.name})`, () => {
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

    it("creates an activated passwordless clan and binds the pending identity", async () => {
      const pending = await createOrRefreshPendingIdentity(db.db, identity);
      const result = await socialSignupClan(
        db.db,
        { clan_name: "Social Clan", admin_name: "Owner" },
        pending.id
      );

      expect(result).not.toHaveProperty("temporaryPassword");
      expect(result.admin).not.toHaveProperty("password_hash");
      expect(result.admin.must_change_password).toBe(false);
      expect(result.billing.email).toBe(identity.email);

      const billing = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get();
      expect(billing?.verifiedAt).toBeTruthy();
      expect(billing?.trialStartedAt).toBeTruthy();
      expect(billing?.trialEndsAt).toBeTruthy();

      const owner = await db.db.select().from(users).where(eq(users.id, result.admin.id)).get();
      expect(owner?.passwordHash).toBeNull();
      expect(owner?.mustChangePassword).toBe(false);

      const linked = await db.db
        .select()
        .from(externalIdentities)
        .where(eq(externalIdentities.id, pending.id))
        .get();
      expect(linked?.userId).toBe(owner?.id);
      expect(linked?.pendingExpiresAt).toBeNull();

      expect((await db.db.select().from(modules).all()).length).toBeGreaterThan(0);
      expect((await db.db.select().from(membersRoles).all()).length).toBeGreaterThan(0);
    });

    it("leaves no partial records when validation fails", async () => {
      const pending = await createOrRefreshPendingIdentity(db.db, identity);
      const before = {
        clans: (await db.db.select().from(clans).all()).length,
        billing: (await db.db.select().from(billingIdentities).all()).length,
        users: (await db.db.select().from(users).all()).length,
      };
      await expect(
        socialSignupClan(db.db, { clan_name: "  ", admin_name: "Owner" }, pending.id)
      ).rejects.toMatchObject({ status: 400 });

      expect((await db.db.select().from(clans).all()).length).toBe(before.clans);
      expect((await db.db.select().from(billingIdentities).all()).length).toBe(before.billing);
      expect((await db.db.select().from(users).all()).length).toBe(before.users);
      const unchanged = await db.db
        .select()
        .from(externalIdentities)
        .where(eq(externalIdentities.id, pending.id))
        .get();
      expect(unchanged?.userId).toBeNull();
    });

    it("rejects a billing email that already used a trial", async () => {
      const beforeClans = (await db.db.select().from(clans).all()).length;
      const clan = await db.db.insert(clans).values({ name: "Existing" }).returning().get();
      await db.db
        .insert(billingIdentities)
        .values({ email: identity.email, clanId: clan.id, trialStartedAt: "2026-01-01T00:00:00.000Z" })
        .run();
      const pending = await createOrRefreshPendingIdentity(db.db, identity);
      await expect(
        socialSignupClan(db.db, { clan_name: "New Clan", admin_name: "Owner" }, pending.id)
      ).rejects.toMatchObject({ status: 402 });

      expect((await db.db.select().from(clans).all()).length).toBe(beforeClans + 1);
      expect(await db.db.select().from(users).all()).toHaveLength(0);
      const unchanged = await db.db
        .select()
        .from(externalIdentities)
        .where(eq(externalIdentities.id, pending.id))
        .get();
      expect(unchanged?.userId).toBeNull();
    });
  });
}
