import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import { applyMigrationStatements } from "../src/core/migrations.js";
import {
  ensureTenantSchema,
  ONBOARDING_BACKFILL_SETTING,
  preflightEmailIdentity,
} from "../src/core/tenant-migration.js";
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
      await db.db.insert(s.clans).values({ id: 2, name: "Second clan" }).run();

      await db.db
        .insert(s.settings)
        .values([
          { clanId: 1, key: "weather_units", value: "metric" },
          { clanId: 2, key: "weather_units", value: "imperial" },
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

      const settings = await db.db.select().from(s.settings).where(eq(s.settings.key, "weather_units")).all();
      const roles = await db.db.select().from(s.membersRoles).where(eq(s.membersRoles.name, "Parent")).all();
      const meals = await db.db.select().from(s.mealPlan).where(eq(s.mealPlan.date, "2026-11-26")).all();
      const cached = await db.db.select().from(s.calendarCache).where(eq(s.calendarCache.eventId, "event-1")).all();

      expect(settings).toHaveLength(2);
      expect(roles).toHaveLength(2);
      expect(meals).toHaveLength(2);
      expect(cached).toHaveLength(2);
    });

    it("keeps foreign-clan ids out of scoped lookups", async () => {
      await db.db.insert(s.clans).values({ id: 2, name: "Second clan" }).run();
      const [user] = await db.db.insert(s.users).values({ clanId: 1, name: "Ada" }).returning();
      const [task] = await db.db.insert(s.tasks).values({ clanId: 1, name: "Dishes" }).returning();
      await db.db
        .insert(s.taskAssignees)
        .values({ clanId: 1, taskId: task.id, userId: user.id })
        .run();
      await db.db
        .insert(s.settings)
        .values({ clanId: 2, key: "weather_units", value: "imperial" })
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
      const [clan] = await db.db.insert(s.clans).values({ name: "New clan" }).returning();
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

    it("uses the onboarding schema without verification token columns", async () => {
      const clanColumns = await db.queryAll("PRAGMA table_info(clans)");
      const billingColumns = await db.queryAll("PRAGMA table_info(billing_identities)");
      const clanNames = clanColumns.map((column) => String(column.name));
      const billingNames = billingColumns.map((column) => String(column.name));

      expect(clanNames).toContain("onboarding_completed_at");
      expect(billingNames).not.toContain("verification_token_hash");
      expect(billingNames).not.toContain("verification_expires_at");
    });

    it("backfills legacy onboarding state once without consuming new clans", async () => {
      await db.db
        .delete(s.settings)
        .where(and(eq(s.settings.clanId, 1), eq(s.settings.key, ONBOARDING_BACKFILL_SETTING)))
        .run();
      await db.db
        .update(s.clans)
        .set({ onboardingCompletedAt: null })
        .where(eq(s.clans.id, 1))
        .run();
      await db.db.insert(s.clans).values({ id: 2, name: "Existing clan" }).run();
      await db.db
        .insert(s.billingIdentities)
        .values([
          { email: "legacy@example.com", clanId: 1 },
          {
            email: "verified@example.com",
            clanId: 2,
            verifiedAt: "2026-01-01 00:00:00",
            trialStartedAt: "2026-01-01 00:00:00",
            trialEndsAt: "2026-01-31 00:00:00",
          },
          {
            email: "trialed@example.com",
            clanId: 2,
            trialStartedAt: "2026-02-01 00:00:00",
            trialEndsAt: "2026-03-01 00:00:00",
          },
        ])
        .run();

      await ensureTenantSchema(db.raw);

      const clansAfter = await db.db.select().from(s.clans).orderBy(s.clans.id).all();
      const identitiesAfter = await db.db.select().from(s.billingIdentities).all();
      const legacyIdentity = identitiesAfter.find((row) => row.email === "legacy@example.com");
      const verifiedIdentity = identitiesAfter.find((row) => row.email === "verified@example.com");
      const trialedIdentity = identitiesAfter.find((row) => row.email === "trialed@example.com");
      expect(clansAfter).toHaveLength(2);
      expect(clansAfter.every((clan) => !!clan.onboardingCompletedAt)).toBe(true);
      expect(legacyIdentity?.verifiedAt).toBeTruthy();
      expect(legacyIdentity?.trialStartedAt).toBeTruthy();
      expect(legacyIdentity?.trialEndsAt).toBeTruthy();
      expect(verifiedIdentity).toMatchObject({
        verifiedAt: "2026-01-01 00:00:00",
        trialStartedAt: "2026-01-01 00:00:00",
        trialEndsAt: "2026-01-31 00:00:00",
      });
      expect(trialedIdentity?.verifiedAt).toBeTruthy();
      expect(trialedIdentity?.trialStartedAt).toBe("2026-02-01 00:00:00");
      expect(trialedIdentity?.trialEndsAt).toBe("2026-03-01 00:00:00");

      await db.db.insert(s.clans).values({ id: 3, name: "New clan" }).run();
      await ensureTenantSchema(db.raw);
      await ensureTenantSchema(db.raw);

      const clansAgain = await db.db.select().from(s.clans).orderBy(s.clans.id).all();
      expect(clansAgain[0].onboardingCompletedAt).toBe(clansAfter[0].onboardingCompletedAt);
      expect(clansAgain[1].onboardingCompletedAt).toBe(clansAfter[1].onboardingCompletedAt);
      expect(clansAgain[2].onboardingCompletedAt).toBeNull();
    });

    it("reapplying the tenant migration leaves the defaults unchanged", async () => {
      const before = await db.queryAll("SELECT id, name FROM clans ORDER BY id");
      await ensureTenantSchema(db.raw);
      await ensureTenantSchema(db.raw);
      const after = await db.queryAll("SELECT id, name FROM clans ORDER BY id");
      const pricing = await db.queryAll("SELECT * FROM pricing_config");

      expect(after).toEqual(before);
      expect(pricing).toHaveLength(1);
      expect(Number(pricing[0].trial_days)).toBe(30);
    });

    it("does not rename the default clan when boot migrations rerun", async () => {
      await db.db.update(s.clans).set({ name: "Fraser Clan" }).where(eq(s.clans.id, 1)).run();
      await ensureTenantSchema(db.raw);
      await ensureTenantSchema(db.raw);
      const [clan] = await db.queryAll("SELECT name FROM clans WHERE id = 1");
      expect(clan.name).toBe("Fraser Clan");
    });

    it("migrates legacy Basic Settings clan names into clans.name once", async () => {
      await db.db.insert(s.clans).values([{ id: 2, name: "The Smiths" }, { id: 3, name: "Keep Me" }]).run();
      await db.db.update(s.clans).set({ name: "My Clan" }).where(eq(s.clans.id, 1)).run();
      await db.db
        .insert(s.settings)
        .values([
          { clanId: 1, key: "family_name", value: "  Fraser  " },
          { clanId: 2, key: "family_name", value: "   " },
          { clanId: 3, key: "weather_units", value: "metric" },
        ])
        .run();

      await ensureTenantSchema(db.raw);

      const names = await db.queryAll("SELECT id, name FROM clans WHERE id IN (1, 2, 3) ORDER BY id");
      expect(names.map((row) => row.name)).toEqual(["Fraser", "The Smiths", "Keep Me"]);
      const legacy = await db.queryAll("SELECT * FROM settings WHERE key = 'family_name'");
      expect(legacy).toHaveLength(0);

      await db.db.update(s.clans).set({ name: "Renamed" }).where(eq(s.clans.id, 1)).run();
      await ensureTenantSchema(db.raw);
      const [renamed] = await db.queryAll("SELECT name FROM clans WHERE id = 1");
      expect(renamed.name).toBe("Renamed");
    });

    it("does not expose a slug column or index on clans", async () => {
      const columns = await db.queryAll("PRAGMA table_info(clans)");
      const indexes = await db.queryAll("PRAGMA index_list(clans)");

      expect(columns.map((column) => String(column.name))).not.toContain("slug");
      expect(indexes.map((index) => String(index.name))).not.toContain("clans_slug_unique");
    });

    it("reapplying the generated migrations leaves no slug schema behind", async () => {
      const dir = path.join(here, "..", "drizzle");
      await applyMigrationStatements(db.raw, dir, { idempotent: true });
      await applyMigrationStatements(db.raw, dir, { idempotent: true });

      const columns = await db.queryAll("PRAGMA table_info(clans)");
      const indexes = await db.queryAll("PRAGMA index_list(clans)");
      const clans = await db.queryAll("SELECT id, name FROM clans ORDER BY id");

      expect(columns.map((column) => String(column.name))).not.toContain("slug");
      expect(indexes.map((index) => String(index.name))).not.toContain("clans_slug_unique");
      expect(clans).toHaveLength(1);
    });

    it("reapplying the generated migrations tolerates tenant-local duplicate role names", async () => {
      const dir = path.join(here, "..", "drizzle");
      await db.db.insert(s.clans).values({ id: 2, name: "Second clan" }).run();
      await db.db
        .insert(s.membersRoles)
        .values([
          { clanId: 1, name: "Parent" },
          { clanId: 2, name: "Parent" },
        ])
        .run();

      await applyMigrationStatements(db.raw, dir, { idempotent: true });
      await applyMigrationStatements(db.raw, dir, { idempotent: true });

      const roles = await db.db
        .select()
        .from(s.membersRoles)
        .where(eq(s.membersRoles.name, "Parent"))
        .all();
      const indexes = await db.queryAll("PRAGMA index_list(member_roles)");
      const indexNames = indexes.map((index) => String(index.name));

      expect(roles).toHaveLength(2);
      expect(indexNames).not.toContain("member_roles_name_unique");
      expect(indexNames).toContain("idx_member_roles_clan_name");
    });

    it("reapplying generated migrations updates default prices without touching overrides", async () => {
      const dir = path.join(here, "..", "drizzle");
      await db.db
        .update(s.pricingConfig)
        .set({ monthlyPrice: 1200, yearlyPrice: 12000 })
        .where(eq(s.pricingConfig.id, 1))
        .run();
      await db.db
        .insert(s.clans)
        .values({ id: 2, name: "Second clan", priceMonthly: 1200, priceYearly: 12000 })
        .run();
      await db.db
        .insert(s.clans)
        .values({
          id: 3,
          name: "Custom clan",
          priceMonthly: 999,
          priceYearly: 9999,
          priceOverridden: true,
        })
        .run();

      await applyMigrationStatements(db.raw, dir, { idempotent: true });

      const [pricing] = await db.db
        .select()
        .from(s.pricingConfig)
        .where(eq(s.pricingConfig.id, 1))
        .all();
      const [normal] = await db.db.select().from(s.clans).where(eq(s.clans.id, 2)).all();
      const [custom] = await db.db.select().from(s.clans).where(eq(s.clans.id, 3)).all();

      expect(pricing).toMatchObject({ monthlyPrice: 500, yearlyPrice: 5000 });
      expect(normal).toMatchObject({ priceMonthly: 500, priceYearly: 5000 });
      expect(custom).toMatchObject({ priceMonthly: 999, priceYearly: 9999 });

      await applyMigrationStatements(db.raw, dir, { idempotent: true });
      const [normalAgain] = await db.db.select().from(s.clans).where(eq(s.clans.id, 2)).all();
      expect(normalAgain.updatedAt).toBe(normal.updatedAt);
    });

    it("allows multiple users with no email", async () => {
      await db.db
        .insert(s.users)
        .values([
          { clanId: 1, name: "First" },
          { clanId: 1, name: "Second" },
        ])
        .run();

      const rows = await db.db.select({ email: s.users.email }).from(s.users).all();
      expect(rows).toHaveLength(2);
      expect(rows.every((row) => row.email === null)).toBe(true);
    });

    it("rejects duplicate normalized user emails", async () => {
      await db.db.insert(s.users).values({ clanId: 1, name: "Ada", email: "ada@example.com" }).run();

      await expect(
        Promise.resolve().then(() =>
          db.db.insert(s.users).values({ clanId: 1, name: "Other Ada", email: "ada@example.com" }).run()
        )
      ).rejects.toThrow(/unique/i);
      expect(await db.db.select().from(s.users).all()).toHaveLength(1);
    });

    it("reapplying email migration leaves normalized identities unchanged", async () => {
      await db.db
        .insert(s.users)
        .values({ clanId: 1, name: "Ada", email: "  Ada@Example.com  ", loginEnabled: true })
        .run();
      await preflightEmailIdentity(db.raw);
      await ensureTenantSchema(db.raw);
      const before = await db.queryAll(
        "SELECT id, email, login_enabled, password_hash, is_admin, role_id FROM users ORDER BY id"
      );

      await ensureTenantSchema(db.raw);
      await ensureTenantSchema(db.raw);
      const after = await db.queryAll(
        "SELECT id, email, login_enabled, password_hash, is_admin, role_id FROM users ORDER BY id"
      );

      expect(after).toEqual(before);
      expect(after[0].email).toBe("ada@example.com");
      expect(Number(after[0].login_enabled)).toBe(1);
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
