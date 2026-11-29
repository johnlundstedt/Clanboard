import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  createOrRefreshPendingIdentity,
  findIdentityBySubject,
  findPendingIdentitiesByEmail,
  linkIdentityToUser,
  listLinkedIdentities,
} from "../src/core/social-identities.js";
import { clans, externalIdentities, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const identity = {
  provider: "google" as const,
  subject: "google-user-1",
  email: "owner@example.com",
  emailVerifiedAt: "2026-01-01T00:00:00.000Z",
  name: "Owner",
  photoUrl: null,
};

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`external identities (${backend.name})`, () => {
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

    it("stores pending identities with a nullable user link and refreshable state", async () => {
      const first = await createOrRefreshPendingIdentity(db.db, identity, 60000);
      expect(first).toMatchObject({
        provider: "google",
        providerSubject: "google-user-1",
        userId: null,
        email: "owner@example.com",
      });
      expect(first.pendingExpiresAt).toBeTruthy();

      const second = await createOrRefreshPendingIdentity(
        db.db,
        { ...identity, email: "new@example.com" },
        120000
      );
      expect(second.id).toBe(first.id);
      expect(second.email).toBe("new@example.com");
      expect(await findIdentityBySubject(db.db, "google", "google-user-1")).toMatchObject({
        id: first.id,
        email: "new@example.com",
      });
      expect(await findPendingIdentitiesByEmail(db.db, "new@example.com")).toHaveLength(1);
    });

    it("enforces one row per provider subject", async () => {
      await createOrRefreshPendingIdentity(db.db, identity);
      await expect(
        db.db.insert(externalIdentities).values({
          provider: "google",
          providerSubject: "google-user-1",
          email: "duplicate@example.com",
        })
      ).rejects.toThrow();
    });

    it("links a pending identity to a user in one clan", async () => {
      const clan = await db.db.insert(clans).values({ name: "Owners" }).returning().get();
      const user = await db.db
        .insert(users)
        .values({ clanId: clan.id, name: "Owner", email: identity.email, loginEnabled: false })
        .returning()
        .get();
      const pending = await createOrRefreshPendingIdentity(db.db, identity);

      const linked = await linkIdentityToUser(db.db, pending.id, user.id, clan.id);
      expect(linked.userId).toBe(user.id);
      expect(linked.pendingExpiresAt).toBeNull();
      expect(await listLinkedIdentities(db.db, user.id)).toHaveLength(1);
      expect(await findPendingIdentitiesByEmail(db.db, identity.email)).toHaveLength(0);

      const rows = await db.db
        .select()
        .from(externalIdentities)
        .where(eq(externalIdentities.id, pending.id))
        .all();
      expect(rows).toHaveLength(1);
    });
  });
}
