import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { verifyCredentials } from "../src/core/auth.js";
import { acceptInvite, createInvite } from "../src/core/invites.js";
import { hashToken } from "../src/core/tokens.js";
import { clans, invitations, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const password = "Strong!Pass1";

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`clan invitations (${backend.name})`, () => {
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

    async function seed() {
      const smiths = await db.db
        .insert(clans)
        .values({ slug: "smiths", name: "Smiths" })
        .returning()
        .get();
      const other = await db.db
        .insert(clans)
        .values({ slug: "other", name: "Other" })
        .returning()
        .get();
      const admin = await db.db
        .insert(users)
        .values({
          clanId: smiths.id,
          name: "Ada",
          email: "ada@example.com",
          isAdmin: true,
          loginEnabled: true,
        })
        .returning()
        .get();
      const member = await db.db
        .insert(users)
        .values({
          clanId: smiths.id,
          name: "Member",
          email: "member@example.com",
          loginEnabled: true,
        })
        .returning()
        .get();
      return { smiths, other, admin, member };
    }

    it("stores only a hashed token and creates the member in the invited clan", async () => {
      const { smiths, other, admin } = await seed();
      const invite = await createInvite(db.db, smiths.id, admin.id, {
        email: "Grace@Example.com",
      });

      const row = await db.db
        .select()
        .from(invitations)
        .where(eq(invitations.id, invite.id))
        .get();
      expect(row).toMatchObject({ clanId: smiths.id, email: "grace@example.com", acceptedAt: null });
      expect(row?.tokenHash).not.toBe(invite.token);
      expect(row?.tokenHash).toBe(await hashToken(invite.token));

      const accepted = await acceptInvite(db.db, {
        token: invite.token,
        slug: smiths.slug,
        name: "Grace",
        password,
      });
      expect(accepted.clan).toMatchObject({ id: smiths.id, slug: "smiths" });
      expect(accepted.user).toMatchObject({
        name: "Grace",
        email: "grace@example.com",
        is_admin: false,
      });
      expect(await verifyCredentials(db.db, "Grace", password, smiths.id)).toMatchObject({
        clan_id: smiths.id,
      });

      const foreignMembers = await db.db
        .select()
        .from(users)
        .where(and(eq(users.clanId, other.id), eq(users.email, "grace@example.com")))
        .all();
      expect(foreignMembers).toHaveLength(0);
    });

    it("rejects reused, expired, and foreign-clan invitations", async () => {
      const { smiths, other, admin } = await seed();
      const reused = await createInvite(db.db, smiths.id, admin.id, {
        email: "reuse@example.com",
      });
      await acceptInvite(db.db, {
        token: reused.token,
        slug: smiths.slug,
        name: "Reuse",
        password,
      });
      await expect(
        acceptInvite(db.db, {
          token: reused.token,
          slug: smiths.slug,
          name: "Reuse",
          password,
        })
      ).rejects.toMatchObject({ status: 400 });

      const expired = await createInvite(db.db, smiths.id, admin.id, {
        email: "expired@example.com",
      });
      await db.db
        .update(invitations)
        .set({ expiresAt: new Date(Date.now() - 1000).toISOString() })
        .where(eq(invitations.id, expired.id))
        .run();
      await expect(
        acceptInvite(db.db, {
          token: expired.token,
          slug: smiths.slug,
          name: "Expired",
          password,
        })
      ).rejects.toMatchObject({ status: 400 });

      const foreign = await createInvite(db.db, smiths.id, admin.id, {
        email: "foreign@example.com",
      });
      await expect(
        acceptInvite(db.db, {
          token: foreign.token,
          slug: other.slug,
          name: "Foreign",
          password,
        })
      ).rejects.toMatchObject({ status: 403 });
      const created = await db.db
        .select()
        .from(users)
        .where(eq(users.email, "foreign@example.com"))
        .all();
      expect(created).toHaveLength(0);
    });

    it("allows only clan admins to create invitations", async () => {
      const { smiths, member } = await seed();
      await expect(
        createInvite(db.db, smiths.id, member.id, { email: "denied@example.com" })
      ).rejects.toMatchObject({ status: 403 });
    });
  });
}
