import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { auditEntries, clans, users } from "../src/schema.js";
import {
  linkSocialIdentity,
  remainingSignInMethods,
  unlinkSocialIdentity,
} from "../src/core/social-links.js";
import {
  createOrRefreshPendingIdentity,
  linkIdentityToUser,
} from "../src/core/social-identities.js";
import type { VerifiedSocialIdentity } from "../src/core/social-oidc.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

function identity(provider: "google" | "microsoft", subject: string): VerifiedSocialIdentity {
  return {
    provider,
    subject,
    email: `${subject}@example.com`,
    emailVerifiedAt: "2026-01-01T00:00:00.000Z",
    name: subject,
    photoUrl: null,
  };
}

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`social link rules (${backend.name})`, () => {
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

    async function seedUser(email: string, passwordHash: string | null = null) {
      const clan = await db.db.insert(clans).values({ name: "Links" }).returning().get();
      const user = await db.db
        .insert(users)
        .values({ clanId: clan.id, name: "Member", email, loginEnabled: true, passwordHash })
        .returning()
        .get();
      return { clan, user, actor: { id: user.id, clanId: clan.id } };
    }

    it("links an identity and writes an audit entry", async () => {
      const { actor } = await seedUser("member@example.com");
      const pending = await createOrRefreshPendingIdentity(db.db, identity("google", "google-1"));
      const linked = await linkSocialIdentity(db.db, pending.id, actor);
      expect(linked.userId).toBe(actor.id);
      expect(await remainingSignInMethods(db.db, actor)).toEqual({
        password: false,
        providers: ["google"],
      });

      const entries = await db.db
        .select()
        .from(auditEntries)
        .where(eq(auditEntries.action, "social_identity_linked"))
        .all();
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({ clanId: actor.clanId, actorId: actor.id });
      expect(JSON.parse(entries[0].newValues ?? "{}")).toMatchObject({ provider: "google" });
    });

    it("blocks unlinking the last method until a password or another provider exists", async () => {
      const { actor } = await seedUser("member@example.com");
      const google = await createOrRefreshPendingIdentity(db.db, identity("google", "google-1"));
      await linkIdentityToUser(db.db, google.id, actor.id, actor.clanId);
      await expect(unlinkSocialIdentity(db.db, google.id, actor)).rejects.toMatchObject({
        status: 409,
      });

      const microsoft = await createOrRefreshPendingIdentity(
        db.db,
        identity("microsoft", "ms-1")
      );
      await linkIdentityToUser(db.db, microsoft.id, actor.id, actor.clanId);
      await unlinkSocialIdentity(db.db, google.id, actor);

      const entries = await db.db
        .select()
        .from(auditEntries)
        .where(eq(auditEntries.action, "social_identity_unlinked"))
        .all();
      expect(entries).toHaveLength(1);
      expect(JSON.parse(entries[0].newValues ?? "{}")).toMatchObject({ provider: "google" });
      expect(await remainingSignInMethods(db.db, actor)).toEqual({
        password: false,
        providers: ["microsoft"],
      });
    });

    it("rejects link and unlink of identities owned by another user", async () => {
      const owner = await seedUser("owner@example.com");
      const other = await seedUser("other@example.com");
      const google = await createOrRefreshPendingIdentity(db.db, identity("google", "google-1"));
      await linkIdentityToUser(db.db, google.id, owner.actor.id, owner.actor.clanId);

      await expect(linkSocialIdentity(db.db, google.id, other.actor)).rejects.toMatchObject({
        status: 409,
      });
      await expect(unlinkSocialIdentity(db.db, google.id, other.actor)).rejects.toMatchObject({
        status: 404,
      });
    });
  });
}
