import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { verifyCredentials } from "../src/core/auth.js";
import { assertClanWritable, getClanAccess } from "../src/core/clan-status.js";
import {
  issueVerification,
  normalizeBillingEmail,
  signupClan,
  verifyEmail,
} from "../src/core/signup.js";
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
  describe(`clan signup (${backend.name})`, () => {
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

    const valid = {
      clan_name: "Smiths",
      slug: "smiths",
      billing_email: "Owner@Example.com",
      admin_name: "Ada",
      password: "S3cret!pass",
    };

    async function counts() {
      const clanRows = await db.db.select().from(clans).all();
      const identities = await db.db.select().from(billingIdentities).all();
      const adminRows = await db.db
        .select()
        .from(users)
        .where(eq(users.email, "owner@example.com"))
        .all();
      return { clans: clanRows.length, identities: identities.length, admins: adminRows.length };
    }

    it("normalizes billing emails", () => {
      expect(normalizeBillingEmail("  Owner@Example.COM ")).toBe("owner@example.com");
      expect(() => normalizeBillingEmail("not-an-email")).toThrow("Invalid billing email");
    });

    it("creates the clan, pending billing identity, and first admin together", async () => {
      const result = await signupClan(db.db, valid);

      expect(result.clan).toMatchObject({ slug: "smiths", name: "Smiths" });
      expect(result.billing).toMatchObject({ email: "owner@example.com", clanId: result.clan.id });
      expect(result.admin).toMatchObject({
        name: "Ada",
        email: "owner@example.com",
        is_admin: true,
        login_enabled: true,
        must_change_password: false,
      });
      expect(result.admin).not.toHaveProperty("password_hash");

      const identity = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get();
      expect(identity).toMatchObject({
        verifiedAt: null,
        verificationTokenHash: null,
        trialStartedAt: null,
        trialEndsAt: null,
      });

      const loggedIn = await verifyCredentials(db.db, "Ada", "S3cret!pass", result.clan.id);
      expect(loggedIn.clan_id).toBe(result.clan.id);
      expect(await counts()).toEqual({ clans: 2, identities: 1, admins: 1 });
    });

    it("keeps unverified clans read-only and starts the trial on verification", async () => {
      const result = await signupClan(db.db, valid);
      const before = await getClanAccess(db.db, result.clan.id);
      expect(before).toMatchObject({
        verified: false,
        readOnly: true,
        readOnlyReason: "unverified",
      });
      expect(before.trialEndsAt).toBeNull();

      const first = await issueVerification(db.db, result.billing.email);
      const second = await issueVerification(db.db, result.billing.email);
      await expect(verifyEmail(db.db, first.token)).rejects.toMatchObject({ status: 400 });

      const verified = await verifyEmail(db.db, second.token);
      expect(Date.parse(verified.trialEndsAt)).toBeGreaterThan(Date.now());
      const identity = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get();
      expect(identity).toMatchObject({
        verifiedAt: verified.verifiedAt,
        trialStartedAt: verified.verifiedAt,
        trialEndsAt: verified.trialEndsAt,
        verificationTokenHash: null,
        verificationExpiresAt: null,
      });

      const after = await getClanAccess(db.db, result.clan.id);
      expect(after).toMatchObject({ verified: true, readOnly: false, readOnlyReason: null });
      await expect(assertClanWritable(db.db, result.clan.id)).resolves.toMatchObject({
        verified: true,
      });
      await expect(issueVerification(db.db, result.billing.email)).rejects.toMatchObject({
        status: 400,
      });
    });

    it("refuses a second trial for an email that already started one", async () => {
      const first = await signupClan(db.db, valid);
      const verification = await issueVerification(db.db, first.billing.email);
      await verifyEmail(db.db, verification.token);
      const before = await counts();

      await expect(
        signupClan(db.db, {
          ...valid,
          clan_name: "Second",
          slug: "second",
          admin_name: "Grace",
        })
      ).rejects.toMatchObject({ status: 402, upgrade_path: "checkout" });
      expect(await counts()).toEqual(before);
    });

    it("rejects taken slugs, duplicate emails, and invalid input without partial rows", async () => {
      await signupClan(db.db, valid);
      const before = await counts();

      await expect(signupClan(db.db, { ...valid, slug: "smiths", billing_email: "two@example.com" }))
        .rejects.toMatchObject({ status: 409 });
      await expect(signupClan(db.db, { ...valid, slug: "others", billing_email: "owner@example.com" }))
        .rejects.toMatchObject({ status: 409 });
      await expect(signupClan(db.db, { ...valid, slug: "bad_slug", billing_email: "three@example.com" }))
        .rejects.toMatchObject({ status: 400 });
      await expect(signupClan(db.db, { ...valid, slug: "valid-slug", password: "short" }))
        .rejects.toMatchObject({ status: 400 });

      expect(await counts()).toEqual(before);
    });
  });
}
