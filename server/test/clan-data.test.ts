import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import {
  exportClanDataForAdmin,
  getClanLifecycleStatus,
  operatorAnonymizeClan,
  operatorDeleteClan,
  operatorExportClan,
} from "../src/core/clan-data.js";
import { initConfig } from "../src/core/config.js";
import { signupClan } from "../src/core/signup.js";
import { auditEntries, clans, instanceOperators, tasks, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const anchor = "2026-01-01T00:00:00.000Z";
const afterGrace = "2026-02-01T00:00:00.000Z";
const beforeGrace = "2026-01-10T00:00:00.000Z";

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`clan data lifecycle (${backend.name})`, () => {
    let db: TestDatabase;

    beforeAll(async () => {
      db = await backend.make();
    });

    afterAll(async () => {
      await db.close();
    });

    beforeEach(async () => {
      initConfig({ DELETION_GRACE_DAYS: "30" });
      if (backend.name === "d1") {
        await closeD1();
        db = await backend.make();
      } else {
        await db.reset();
      }
      await db.db
        .insert(instanceOperators)
        .values({ username: "sysop", passwordHash: "hash", createdAt: anchor })
        .run();
    });

    async function setup() {
      const alpha = await signupClan(db.db, {
        clan_name: "Alpha",
        slug: "alpha",
        billing_email: "alpha@example.com",
        admin_name: "Alice",
        password: "Strong!Pass1",
      });
      const gamma = await signupClan(db.db, {
        clan_name: "Gamma",
        slug: "gamma",
        billing_email: "gamma@example.com",
        admin_name: "Gina",
        password: "Strong!Pass1",
      });
      await db.db.insert(tasks).values({ clanId: alpha.clan.id, name: "Alpha task" }).run();
      await db.db.insert(tasks).values({ clanId: gamma.clan.id, name: "Gamma task" }).run();
      await db.db
        .update(clans)
        .set({
          operationalStatus: "disabled",
          operationalStatusChangedAt: anchor,
          billingStatusChangedAt: anchor,
        })
        .where(eq(clans.id, alpha.clan.id))
        .run();
      const operator = await db.db
        .select()
        .from(instanceOperators)
        .where(eq(instanceOperators.username, "sysop"))
        .get();
      if (!operator) throw new Error("operator fixture missing");
      return {
        alphaId: alpha.clan.id,
        gammaId: gamma.clan.id,
        adminId: alpha.admin.id,
        operatorId: operator.id,
      };
    }

    it("exports only the requested clan for admins and audits the export", async () => {
      const { alphaId, gammaId, adminId } = await setup();

      const data = await exportClanDataForAdmin(db.db, alphaId, adminId, afterGrace);

      expect(data.format).toBe("clanboard-export-v1");
      expect(data.clanId).toBe(alphaId);
      expect(data.tables.users).toHaveLength(1);
      expect(data.tables.tasks).toEqual([
        expect.objectContaining({ clan_id: alphaId, name: "Alpha task" }),
      ]);
      expect(data.tables.tasks).not.toEqual(
        expect.arrayContaining([expect.objectContaining({ name: "Gamma task" })])
      );
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit).toMatchObject({
        clanId: alphaId,
        actorType: "member",
        actorId: adminId,
        action: "clan.export",
        createdAt: afterGrace,
      });
      expect(gammaId).toBeGreaterThan(0);
    });

    it("rejects operator export before grace ends", async () => {
      const { alphaId, operatorId } = await setup();

      await expect(
        operatorExportClan(db.db, alphaId, { operatorId, now: beforeGrace })
      ).rejects.toThrow(/grace period/i);
      expect(await db.db.select().from(auditEntries)).toHaveLength(0);
    });

    it("allows audited operator export after grace ends", async () => {
      const { alphaId, operatorId } = await setup();

      const data = await operatorExportClan(db.db, alphaId, {
        operatorId,
        reason: "support handoff",
        now: afterGrace,
      });

      expect(data.tables.users).toHaveLength(1);
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit).toMatchObject({
        action: "operator.export_clan",
        actorType: "operator",
        reason: "support handoff",
      });
    });

    it("anonymizes member and billing data after grace", async () => {
      const { alphaId, operatorId } = await setup();

      const result = await operatorAnonymizeClan(db.db, alphaId, {
        operatorId,
        reason: "retention request",
        now: afterGrace,
      });

      expect(result.ok).toBe(true);
      const member = await db.db.select().from(users).where(eq(users.clanId, alphaId)).get();
      expect(member).toMatchObject({ name: "Anonymized member", email: null, passwordHash: null });
      const clan = await db.db.select().from(clans).where(eq(clans.id, alphaId)).get();
      expect(clan?.anonymizedAt).toBe(afterGrace);
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit?.action).toBe("operator.anonymize_clan");
    });

    it("rejects deletion before grace, then allows an audited override", async () => {
      const { alphaId, gammaId, operatorId } = await setup();

      const lifecycle = await getClanLifecycleStatus(db.db, alphaId, beforeGrace);
      expect(lifecycle.graceEnded).toBe(false);
      expect(lifecycle.graceExpiresAt).toBe("2026-01-31T00:00:00.000Z");

      await expect(
        operatorDeleteClan(db.db, alphaId, { operatorId, now: beforeGrace })
      ).rejects.toThrow(/grace period/i);
      await expect(
        operatorDeleteClan(db.db, alphaId, { operatorId, override: true, now: beforeGrace })
      ).rejects.toThrow(/audit reason/i);
      expect(await db.db.select().from(clans).where(eq(clans.id, alphaId))).toHaveLength(1);

      const result = await operatorDeleteClan(db.db, alphaId, {
        operatorId,
        override: true,
        reason: "legal hold expired",
        now: beforeGrace,
      });

      expect(result.ok).toBe(true);
      expect(await db.db.select().from(clans).where(eq(clans.id, alphaId))).toHaveLength(0);
      expect(await db.db.select().from(tasks).where(eq(tasks.clanId, alphaId))).toHaveLength(0);
      expect(await db.db.select().from(tasks).where(eq(tasks.clanId, gammaId))).toHaveLength(1);
      const audit = await db.db.select().from(auditEntries).get();
      expect(audit).toMatchObject({
        clanId: null,
        actorType: "operator",
        actorId: operatorId,
        action: "operator.delete_clan",
        targetId: alphaId,
        reason: "legal hold expired",
      });
      expect(JSON.parse(audit!.oldValues ?? "{}")).toMatchObject({ override: true });
    });
  });
}
