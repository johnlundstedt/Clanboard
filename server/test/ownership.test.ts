import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import { deleteMember, updateMember } from "../src/core/admin.js";
import {
  getClanOwner,
  listTransferTargets,
  transferClanOwnership,
} from "../src/core/ownership.js";
import { signupClan } from "../src/core/signup.js";
import { auditEntries, billingIdentities, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const now = "2026-02-02T03:04:05.000Z";

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`clan ownership (${backend.name})`, () => {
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

    async function addAdmin(clanId: number, name: string, email: string, loginEnabled = true) {
      return db.db
        .insert(users)
        .values({
          clanId,
          name,
          email,
          isAdmin: true,
          loginEnabled,
          passwordHash: loginEnabled ? "hash" : null,
        })
        .returning()
        .get();
    }

    async function setup(withSecondAdmin = false) {
      const alpha = await signupClan(db.db, {
        clan_name: "Alpha",
        billing_email: "alice@example.com",
        admin_name: "Alice",
        password: "Strong!Pass1",
      });
      const gamma = await signupClan(db.db, {
        clan_name: "Gamma",
        billing_email: "gina@example.com",
        admin_name: "Gina",
        password: "Strong!Pass1",
      });
      let bob: { id: number } | null = null;
      if (withSecondAdmin) {
        bob = await addAdmin(alpha.clan.id, "Bob", "bob@example.com");
      }
      return {
        alphaId: alpha.clan.id,
        gammaId: gamma.clan.id,
        aliceId: alpha.admin.id,
        ginaId: gamma.admin.id,
        bobId: bob?.id ?? null,
      };
    }

    it("transfers ownership to an active same-clan admin and keeps the old owner", async () => {
      const { alphaId, aliceId, bobId } = await setup(true);
      if (!bobId) throw new Error("admin fixture missing");

      const result = await transferClanOwnership(db.db, alphaId, bobId, {
        actorUserId: aliceId,
        reason: "stepping back",
        now,
      });

      expect(result).toMatchObject({
        ok: true,
        owner: { id: bobId, email: "bob@example.com" },
        billing_email: "bob@example.com",
        previous_owner: { id: aliceId },
      });
      expect(await getClanOwner(db.db, alphaId)).toMatchObject({
        id: bobId,
        name: "Bob",
        email: "bob@example.com",
      });
      const identity = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.clanId, alphaId))
        .get();
      expect(identity?.email).toBe("bob@example.com");
      const newOwner = await db.db.select().from(users).where(eq(users.id, bobId)).get();
      expect(newOwner?.email).toBe("bob@example.com");
      const oldOwner = await db.db.select().from(users).where(eq(users.id, aliceId)).get();
      expect(oldOwner).toMatchObject({ isAdmin: true, name: "Alice", email: "alice@example.com" });
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit).toMatchObject({
        clanId: alphaId,
        actorType: "member",
        actorId: aliceId,
        action: "clan.ownership_transfer",
        targetId: bobId,
        reason: "stepping back",
      });
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({ owner_id: aliceId });
      expect(JSON.parse(audit!.newValues ?? "{}")).toMatchObject({ owner_id: bobId });
    });

    it("rejects foreign, non-active, and already-owner targets", async () => {
      const { alphaId, aliceId, ginaId } = await setup(true);
      const inactive = await addAdmin(alphaId, "Inactive", "inactive@example.com", false);

      await expect(
        transferClanOwnership(db.db, alphaId, ginaId, { actorUserId: aliceId })
      ).rejects.toThrow(/admin in this clan/i);
      await expect(
        transferClanOwnership(db.db, alphaId, inactive!.id, { actorUserId: aliceId })
      ).rejects.toThrow(/active admin/i);
      await expect(
        transferClanOwnership(db.db, alphaId, aliceId, { actorUserId: aliceId })
      ).rejects.toThrow(/already/i);

      const [locked] = await db.db
        .insert(users)
        .values({
          clanId: alphaId,
          name: "Locked",
          email: "locked@example.com",
          isAdmin: true,
          loginEnabled: true,
          passwordHash: "hash",
          locked: true,
        })
        .returning()
        .all();
      const [noPassword] = await db.db
        .insert(users)
        .values({
          clanId: alphaId,
          name: "No Password",
          email: "nopass@example.com",
          isAdmin: true,
          loginEnabled: true,
        })
        .returning()
        .all();
      const [noEmail] = await db.db
        .insert(users)
        .values({
          clanId: alphaId,
          name: "No Email",
          isAdmin: true,
          loginEnabled: true,
          passwordHash: "hash",
        })
        .returning()
        .all();
      await expect(
        transferClanOwnership(db.db, alphaId, locked!.id, { actorUserId: aliceId })
      ).rejects.toThrow(/active admin/i);
      await expect(
        transferClanOwnership(db.db, alphaId, noPassword!.id, { actorUserId: aliceId })
      ).rejects.toThrow(/active admin/i);
      await expect(
        transferClanOwnership(db.db, alphaId, noEmail!.id, { actorUserId: aliceId })
      ).rejects.toThrow(/email/i);
    });

    it("lists only active admins in the clan as transfer targets", async () => {
      const { alphaId, aliceId, ginaId } = await setup(true);
      await addAdmin(alphaId, "Inactive", "inactive@example.com", false);

      const targets = await listTransferTargets(db.db, alphaId, aliceId);
      expect(targets.map((m) => m.email)).toEqual(["bob@example.com"]);
      expect(targets.map((m) => m.id)).not.toContain(ginaId);
    });

    it("rejects demoting or deleting the last admin", async () => {
      const { alphaId, aliceId } = await setup();

      await expect(
        updateMember(db.db, aliceId, { is_admin: false }, alphaId)
      ).rejects.toThrow(/at least one admin/i);
      await expect(deleteMember(db.db, aliceId, alphaId)).rejects.toThrow(/transfer ownership/i);
      expect(await db.db.select().from(users).where(eq(users.clanId, alphaId))).toHaveLength(1);
    });

    it("allows demotion and deletion after another admin exists, but protects the owner", async () => {
      const { alphaId, aliceId, bobId } = await setup(true);
      if (!bobId) throw new Error("admin fixture missing");

      await expect(deleteMember(db.db, aliceId, alphaId)).rejects.toThrow(/transfer ownership/i);

      await transferClanOwnership(db.db, alphaId, bobId, { actorUserId: aliceId, now });
      await updateMember(db.db, aliceId, { is_admin: false }, alphaId);
      await deleteMember(db.db, aliceId, alphaId);

      expect(await db.db.select().from(users).where(eq(users.clanId, alphaId))).toHaveLength(1);
      expect(await getClanOwner(db.db, alphaId)).toMatchObject({ id: bobId });
    });
  });
}
