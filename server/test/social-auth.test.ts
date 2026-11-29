import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { DbClient } from "../src/core/db.js";
import { resolveSocialIdentity } from "../src/core/social-auth.js";
import { clans, externalIdentities, instanceOperators, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

function identity(email = "owner@example.com") {
  return {
    provider: "google" as const,
    subject: "google-owner",
    email,
    emailVerifiedAt: "2026-01-01T00:00:00.000Z",
    name: "Owner",
    photoUrl: null,
  };
}

function duplicateEmailDb(): DbClient {
  const row = {
    id: 1,
    clanId: 1,
    name: "Owner",
    email: "owner@example.com",
    loginEnabled: true,
    locked: false,
    isKiosk: false,
    systemAccount: false,
  };
  return {
    select: () => ({
      from: (table: unknown) => ({
        where: () => ({
          get: async () => (table === externalIdentities || table === instanceOperators ? null : row),
          all: async () => (table === users ? [row, { ...row, id: 2 }] : []),
        }),
      }),
    }),
  } as unknown as DbClient;
}

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`social identity resolution (${backend.name})`, () => {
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

    async function seedUser(overrides: Record<string, unknown> = {}) {
      const clan = await db.db.insert(clans).values({ name: "Test" }).returning().get();
      const user = await db.db
        .insert(users)
        .values({
          clanId: clan.id,
          name: "Owner",
          email: "owner@example.com",
          loginEnabled: true,
          passwordHash: null,
          mustChangePassword: false,
          ...overrides,
        })
        .returning()
        .get();
      return { clan, user };
    }

    it("auto-links a verified email to exactly one eligible passwordless user", async () => {
      const { user } = await seedUser();
      const result = await resolveSocialIdentity(db.db, identity());
      expect(result.outcome).toBe("signed-in");
      if (result.outcome !== "signed-in") return;
      expect(result.user.id).toBe(user.id);
      expect(result.user.password_hash).toBeNull();
      expect(result.user.must_change_password).toBe(false);
      expect(result.identity.userId).toBe(user.id);
    });

    it("starts pending signup when no user matches", async () => {
      const result = await resolveSocialIdentity(db.db, identity());
      expect(result.outcome).toBe("pending-signup");
      if (result.outcome !== "pending-signup") return;
      expect(result.identity.userId).toBeNull();
      expect(result.identity.pendingExpiresAt).toBeTruthy();
    });

    it("returns an explicit-link outcome for an authenticated flow with a different email", async () => {
      const { clan, user } = await seedUser({ email: "member@example.com" });
      const result = await resolveSocialIdentity(db.db, identity(), {
        id: user.id,
        clanId: clan.id,
      });
      expect(result.outcome).toBe("explicit-link");
      if (result.outcome !== "explicit-link") return;
      expect(result.identity.userId).toBeNull();
      expect(result.actor.id).toBe(user.id);
    });

    it("rejects an identity already linked to another user", async () => {
      const first = await seedUser({ email: "first@example.com" });
      const second = await seedUser({ email: "second@example.com" });
      const linked = await resolveSocialIdentity(db.db, identity("first@example.com"));
      if (linked.outcome !== "signed-in") throw new Error("expected auto-link");
      expect(linked.user.id).toBe(first.user.id);
      await expect(
        resolveSocialIdentity(db.db, identity("second@example.com"), {
          id: second.user.id,
          clanId: second.clan.id,
        })
      ).rejects.toMatchObject({ status: 409 });
    });

    it("rejects disabled, locked, kiosk, system, and operator accounts", async () => {
      const cases = [
        { label: "disabled", email: "disabled@example.com", values: { loginEnabled: false } },
        { label: "locked", email: "locked@example.com", values: { locked: true } },
        { label: "kiosk", email: "kiosk@example.com", values: { isKiosk: true } },
        { label: "system", email: "system@example.com", values: { systemAccount: true } },
      ];
      for (const item of cases) {
        await seedUser({ email: item.email, ...item.values });
        await expect(resolveSocialIdentity(db.db, identity(item.email))).rejects.toMatchObject({
          status: 403,
        });
      }
      await seedUser({ email: "operator@example.com" });
      await db.db
        .insert(instanceOperators)
        .values({ username: "operator@example.com", passwordHash: "hash" })
        .run();
      await expect(
        resolveSocialIdentity(db.db, identity("operator@example.com"))
      ).rejects.toMatchObject({ status: 403 });
    });

    it("rejects impersonated explicit linking", async () => {
      const { clan, user } = await seedUser();
      await expect(
        resolveSocialIdentity(db.db, identity("different@example.com"), {
          id: user.id,
          clanId: clan.id,
          impersonating: true,
        })
      ).rejects.toMatchObject({ status: 403 });
    });
  });
}

describe("social identity resolution duplicate email guard", () => {
  it("rejects more than one eligible match", async () => {
    await expect(resolveSocialIdentity(duplicateEmailDb(), identity())).rejects.toMatchObject({
      status: 409,
    });
  });
});
