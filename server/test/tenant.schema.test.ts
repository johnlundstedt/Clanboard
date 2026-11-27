import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { applyMigrationStatements } from "../src/core/migrations.js";
import { ensureTenantSchema } from "../src/core/tenant-migration.js";
import { D1_SCHEMA } from "../src/db/d1-schema.js";
import * as s from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const here = path.dirname(fileURLToPath(import.meta.url));

afterAll(async () => {
  await closeD1();
});

describe("generated worker schema", () => {
  it("matches the sorted generated migration SQL", async () => {
    const dir = path.join(here, "..", "drizzle");
    const files = (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort();
    const parts = await Promise.all(files.map((f) => readFile(path.join(dir, f), "utf8")));
    const expected = parts.join("\n").trim();

    expect(D1_SCHEMA).toBe(expected);
    expect(`${expected}\n-- stale`).not.toBe(D1_SCHEMA);
  });
});

for (const backend of backends) {
  describe(`tenant schema (${backend.name})`, () => {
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

    it("allows tenant-local duplicate names and slots", async () => {
      await db.db.insert(s.clans).values({ id: 2, slug: "second", name: "Second clan" }).run();

      await db.db
        .insert(s.settings)
        .values([
          { clanId: 1, key: "family_name", value: "First" },
          { clanId: 2, key: "family_name", value: "Second" },
        ])
        .run();
      await db.db
        .insert(s.modules)
        .values([
          { clanId: 1, name: "tasks", enabled: true },
          { clanId: 2, name: "tasks", enabled: true },
        ])
        .run();
      await db.db
        .insert(s.membersRoles)
        .values([
          { clanId: 1, name: "Parent" },
          { clanId: 2, name: "Parent" },
        ])
        .run();
      await db.db
        .insert(s.taskCategories)
        .values([
          { clanId: 1, name: "Chores" },
          { clanId: 2, name: "Chores" },
        ])
        .run();
      await db.db
        .insert(s.mealPlan)
        .values([
          { clanId: 1, date: "2026-11-26", mealSlot: "dinner", text: "First" },
          { clanId: 2, date: "2026-11-26", mealSlot: "dinner", text: "Second" },
        ])
        .run();

      const [firstConnection] = await db.db
        .insert(s.calendarConnections)
        .values({ clanId: 1, calendarId: "first" })
        .returning();
      const [secondConnection] = await db.db
        .insert(s.calendarConnections)
        .values({ clanId: 2, calendarId: "second" })
        .returning();
      await db.db
        .insert(s.calendarCache)
        .values([
          { clanId: 1, connectionId: firstConnection.id, eventId: "event-1" },
          { clanId: 2, connectionId: secondConnection.id, eventId: "event-1" },
        ])
        .run();

      const settings = await db.db.select().from(s.settings).where(eq(s.settings.key, "family_name")).all();
      const roles = await db.db.select().from(s.membersRoles).where(eq(s.membersRoles.name, "Parent")).all();
      const meals = await db.db.select().from(s.mealPlan).where(eq(s.mealPlan.date, "2026-11-26")).all();
      const cached = await db.db.select().from(s.calendarCache).where(eq(s.calendarCache.eventId, "event-1")).all();

      expect(settings).toHaveLength(2);
      expect(roles).toHaveLength(2);
      expect(meals).toHaveLength(2);
      expect(cached).toHaveLength(2);
    });

    it("keeps foreign-clan ids out of scoped lookups", async () => {
      await db.db.insert(s.clans).values({ id: 2, slug: "second", name: "Second clan" }).run();
      const [user] = await db.db.insert(s.users).values({ clanId: 1, name: "Ada" }).returning();
      const [task] = await db.db.insert(s.tasks).values({ clanId: 1, name: "Dishes" }).returning();
      await db.db
        .insert(s.taskAssignees)
        .values({ clanId: 1, taskId: task.id, userId: user.id })
        .run();
      await db.db
        .insert(s.settings)
        .values({ clanId: 2, key: "family_name", value: "Second" })
        .run();

      const foreignUsers = await db.db
        .select()
        .from(s.users)
        .where(and(eq(s.users.clanId, 2), eq(s.users.id, user.id)))
        .all();
      const foreignAssignees = await db.db
        .select()
        .from(s.taskAssignees)
        .where(and(eq(s.taskAssignees.clanId, 2), eq(s.taskAssignees.taskId, task.id)))
        .all();

      expect(foreignUsers).toHaveLength(0);
      expect(foreignAssignees).toHaveLength(0);
    });

    it("starts new clans with the expected operational and billing status", async () => {
      await db.db.insert(s.clans).values({ slug: "new", name: "New clan" }).run();
      const [clan] = await db.db.select().from(s.clans).where(eq(s.clans.slug, "new")).all();
      const [defaultClan] = await db.queryAll("SELECT * FROM clans WHERE id = 1");

      expect(clan.operationalStatus).toBe("active");
      expect(clan.billingStatus).toBe("trialing");
      expect(clan.statusReason).toBeNull();
      expect(clan.operationalStatusChangedAt).toBeTruthy();
      expect(clan.billingStatusChangedAt).toBeTruthy();
      expect(clan.createdAt).toBeTruthy();
      expect(clan.updatedAt).toBeTruthy();
      expect(defaultClan.operational_status).toBe("active");
      expect(defaultClan.billing_status).toBe("active");
      expect(defaultClan.status_reason).toBeNull();
    });

    it("reapplying the tenant migration leaves the defaults unchanged", async () => {
      const before = await db.queryAll("SELECT id, slug, name FROM clans ORDER BY id");
      await ensureTenantSchema(db.raw);
      await ensureTenantSchema(db.raw);
      const after = await db.queryAll("SELECT id, slug, name FROM clans ORDER BY id");
      const pricing = await db.queryAll("SELECT * FROM pricing_config");

      expect(after).toEqual(before);
      expect(pricing).toHaveLength(1);
      expect(Number(pricing[0].trial_days)).toBe(30);
    });

    it("reports a failed migration statement with actionable context", async () => {
      await expect(
        applyMigrationStatements(db.raw, [
          "CREATE TABLE `__migration_failure_probe` (`id` integer)",
          "THIS IS NOT SQL",
        ])
      ).rejects.toThrow(/Migration statement failed: THIS IS NOT SQL/);
    });
  });
}
