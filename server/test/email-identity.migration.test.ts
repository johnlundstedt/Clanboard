import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { initConfig } from "../src/core/config.js";
import { ensureTenantSchema, preflightEmailIdentity } from "../src/core/tenant-migration.js";
import { billingIdentities, clans, membersRoles, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

const CONFIG_EMAIL = "config-admin@example.com";

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`email identity migration (${backend.name})`, () => {
    let db: TestDatabase;

    beforeAll(async () => {
      db = await backend.make();
    });

    beforeEach(async () => {
      initConfig({ ADMIN_EMAIL: CONFIG_EMAIL, CLAN_NAME: "My Clan" });
      if (backend.name === "d1") {
        await closeD1();
        db = await backend.make();
      } else {
        await db.reset();
      }
      await db.db.insert(clans).values({ id: 2, name: "Second" }).run();
    });

    afterAll(async () => {
      await db.close();
    });

    it("fails preflight on duplicate normalized emails and names them", async () => {
      await db.db
        .insert(users)
        .values([
          { clanId: 1, name: "First", email: "Duplicate@Example.com" },
          { clanId: 2, name: "Second", email: "  duplicate@example.com  " },
        ])
        .run();

      await expect(preflightEmailIdentity(db.raw)).rejects.toThrow(
        /Migration failed: duplicate login emails must be resolved: duplicate@example.com/
      );
      expect((await db.queryAll("SELECT email FROM users ORDER BY id")).map((row) => row.email)).toEqual([
        "Duplicate@Example.com",
        "  duplicate@example.com  ",
      ]);
    });

    it("normalizes stored emails and then rejects duplicates", async () => {
      await db.db
        .insert(users)
        .values({ clanId: 2, name: "Ada", email: "  Ada@Example.com  ", loginEnabled: true })
        .run();

      await ensureTenantSchema(db.raw);
      expect((await db.queryAll("SELECT email FROM users WHERE name = 'Ada'"))[0].email).toBe(
        "ada@example.com"
      );
      await expect(
        Promise.resolve().then(() =>
          db.db
            .insert(users)
            .values({ clanId: 2, name: "Other Ada", email: "ada@example.com" })
            .run()
        )
      ).rejects.toThrow(/unique/i);
    });

    it("backfills the lowest-id owner admin when the identity is unambiguous", async () => {
      await db.db
        .insert(users)
        .values([
          {
            clanId: 1,
            name: "First admin",
            passwordHash: "owner-hash",
            isAdmin: true,
            loginEnabled: false,
          },
          {
            clanId: 1,
            name: "Later admin",
            passwordHash: "later-hash",
            isAdmin: true,
            loginEnabled: false,
          },
        ])
        .run();

      await ensureTenantSchema(db.raw);
      const rows = await db.queryAll("SELECT name, email, login_enabled FROM users ORDER BY id");
      expect(rows.find((row) => row.name === "First admin")).toMatchObject({
        email: CONFIG_EMAIL,
        login_enabled: 1,
      });
      expect(rows.find((row) => row.name === "Later admin")).toMatchObject({ email: null });
      expect(Number(rows.find((row) => row.name === "Later admin")?.login_enabled)).toBe(0);
    });

    it("does not invent an email from ambiguous billing identities or a conflicting config email", async () => {
      await db.db
        .insert(billingIdentities)
        .values([
          { email: "first-billing@example.com", clanId: 1 },
          { email: "second-billing@example.com", clanId: 1 },
        ])
        .run();
      await db.db
        .insert(users)
        .values([
          { clanId: 2, name: "Config holder", email: CONFIG_EMAIL, loginEnabled: true },
          { clanId: 1, name: "Owner", isAdmin: true, loginEnabled: true },
        ])
        .run();

      await ensureTenantSchema(db.raw);
      const rows = await db.queryAll("SELECT name, email, login_enabled FROM users ORDER BY id");
      expect(rows.map((row) => row.email)).toEqual([CONFIG_EMAIL, null]);
      expect(rows.some((row) => String(row.email ?? "").includes("billing"))).toBe(false);
      expect(Number(rows.find((row) => row.name === "Owner")?.login_enabled)).toBe(0);
    });

    it("disables login for null and empty emails while preserving passwords and roles", async () => {
      const [role] = await db.db
        .insert(membersRoles)
        .values({ clanId: 1, name: "Parent" })
        .returning()
        .all();
      await db.db
        .insert(users)
        .values([
          { clanId: 2, name: "Config holder", email: CONFIG_EMAIL, loginEnabled: true },
          {
            clanId: 1,
            name: "Null email",
            email: null,
            passwordHash: "null-hash",
            roleId: role!.id!,
            isAdmin: true,
            loginEnabled: true,
          },
          {
            clanId: 1,
            name: "Empty email",
            email: "",
            passwordHash: "empty-hash",
            roleId: role!.id!,
            loginEnabled: true,
          },
        ])
        .run();

      await ensureTenantSchema(db.raw);
      const rows = await db.queryAll(
        "SELECT name, email, login_enabled, password_hash, role_id, is_admin FROM users ORDER BY id"
      );
      const disabled = rows.filter((row) => row.name !== "Config holder");
      expect(disabled).toHaveLength(2);
      expect(disabled.every((row) => Number(row.login_enabled) === 0)).toBe(true);
      expect(disabled.map((row) => row.password_hash)).toEqual(["null-hash", "empty-hash"]);
      expect(disabled.every((row) => Number(row.role_id) === Number(role!.id!))).toBe(true);
      expect(Number(disabled[0].is_admin)).toBe(1);
    });

    it("keeps migrated emails and disabled users stable across repeated migrations", async () => {
      await db.db
        .insert(users)
        .values([
          {
            clanId: 1,
            name: "Owner",
            passwordHash: "owner-hash",
            isAdmin: true,
            loginEnabled: false,
          },
          { clanId: 1, name: "Child", email: null, passwordHash: "child-hash", loginEnabled: true },
        ])
        .run();

      await ensureTenantSchema(db.raw);
      const before = await db.queryAll(
        "SELECT id, email, login_enabled, password_hash, role_id, is_admin FROM users ORDER BY id"
      );
      expect(before.find((row) => row.email === CONFIG_EMAIL)).toMatchObject({
        login_enabled: 1,
      });
      expect(
        Number(
          (await db.queryAll("SELECT login_enabled FROM users WHERE name = 'Child'"))[0].login_enabled
        )
      ).toBe(0);

      await ensureTenantSchema(db.raw);
      await ensureTenantSchema(db.raw);
      const after = await db.queryAll(
        "SELECT id, email, login_enabled, password_hash, role_id, is_admin FROM users ORDER BY id"
      );
      expect(after).toEqual(before);
    });
  });
}
