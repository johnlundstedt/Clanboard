import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "../src/schema.js";
import * as admin from "../src/core/admin.js";
import { setSetting } from "../src/core/db.js";
import { verifyPassword } from "../src/core/auth.js";
import { ROLE_CAPABILITIES } from "../src/core/role-caps.js";
import {
  closeD1,
  makeD1Database,
  makeSqliteDatabase,
  type TestDatabase,
} from "./helpers/db.js";

// admin core: default role seeding, household settings, role/module-grant CRUD,
// member CRUD with hashed passwords, and per-member overrides — proven identical
// on better-sqlite3 and D1.

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`core/admin (${backend.name})`, () => {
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

    describe("seedDefaultRoles", () => {
      it("seeds the four default roles with the role matrix, once", async () => {
        await admin.seedDefaultRoles(db.db);
        const roles = await db.db.select().from(s.membersRoles).orderBy(s.membersRoles.id).all();
        expect(roles.map((r) => r.name)).toEqual(["Parent", "Older Kids", "Younger Kids", "Kiosk"]);

        const parents = await admin.getRole(db.db, roles[0].id);
        const parentsFull = parents && (await admin.roleWithGrants(db.db, parents));
        expect(parentsFull?.modules.map((m) => m.name).sort()).toEqual(["calendar", "lists", "meal-plan", "tasks"]);
        const tasks = parentsFull?.modules.find((m) => m.name === "tasks");
        for (const cap of ROLE_CAPABILITIES.tasks) expect(tasks?.caps[cap]).toBe(true);

        const older = await admin.getRole(db.db, roles[1].id);
        const olderFull = older && (await admin.roleWithGrants(db.db, older));
        const olderTasks = olderFull?.modules.find((m) => m.name === "tasks");
        expect(olderTasks?.caps.assign_others).toBe(false);

        // Idempotent: a second pass adds nothing
        await admin.seedDefaultRoles(db.db);
        const again = await db.db.select().from(s.membersRoles).all();
        expect(again).toHaveLength(4);
      });
    });

    describe("renameRole", () => {
      it("renames in place, keeping the id, its grants and its members", async () => {
        await admin.seedDefaultRoles(db.db);
        const roles = await db.db.select().from(s.membersRoles).orderBy(s.membersRoles.id).all();
        const parentId = roles[0].id;
        await admin.createMember(db.db, { name: "Johanna", role_id: parentId });

        await admin.renameRole(db.db, "Parents", "Parent");

        const renamed = await db.db.select().from(s.membersRoles).all();
        expect(renamed.map((r) => r.name)).toEqual(["Parent", "Older Kids", "Younger Kids", "Kiosk"]);
        // Same row: members and role_modules rows key off the id
        expect(renamed[0].id).toBe(parentId);
        const member = await db.db.select().from(s.users).all();
        expect(member.find((u) => u.name === "Johanna")?.roleId).toBe(parentId);
        const grants = await admin.listRoleGrants(db.db, parentId);
        expect(grants.find((g) => g.name === "tasks")?.caps.review).toBe(true);

        // Idempotent, and never clobbers a role that already holds the name
        await admin.renameRole(db.db, "Parents", "Parent");
        await admin.renameRole(db.db, "Older Kids", "Parent");
        expect((await db.db.select().from(s.membersRoles).all()).map((r) => r.name)).toEqual([
          "Parent",
          "Older Kids",
          "Younger Kids",
          "Kiosk",
        ]);
      });

      it("does nothing when the old role was never there", async () => {
        await admin.renameRole(db.db, "Parents", "Parent");
        expect(await db.db.select().from(s.membersRoles).all()).toEqual([]);
      });
    });

    describe("roleCapabilities catalog", () => {
      it("exposes the four grantable modules and the tasks capability set", () => {
        const catalog = admin.roleCapabilities();
        expect(catalog.modules.map((m) => m.name)).toEqual(["tasks", "lists", "meal-plan", "calendar"]);
        const tasks = catalog.modules.find((m) => m.name === "tasks");
        expect(tasks?.caps.length).toBe(ROLE_CAPABILITIES.tasks.length);
        expect(tasks?.caps[0]).toEqual({ key: "view_others", label: "View other's tasks" });
      });
    });

    describe("settings", () => {
      it("defaults flags to enabled and units to metric", async () => {
        const settings = await admin.getAdminSettings(db.db);
        expect(settings.clan_name).toBe("My Clan");
        expect(settings.weather_units).toBe("metric");
        expect(settings.tasks_enable_categories).toBe(true);
        expect(settings.holiday_lookahead_days).toBe(45);
        expect(settings.speech_rate).toBe(1);
      });

      it("rejects a blank clan name and keeps the previous one", async () => {
        await admin.updateAdminSettings(db.db, { clan_name: "Fraser" });
        await expect(admin.updateAdminSettings(db.db, { clan_name: "   " })).rejects.toThrow(/Clan name is required/);
        expect((await admin.getAdminSettings(db.db)).clan_name).toBe("Fraser");
      });

      it("caps the clan name at 80 characters", async () => {
        await admin.updateAdminSettings(db.db, { clan_name: "x".repeat(100) });
        expect((await admin.getAdminSettings(db.db)).clan_name).toBe("x".repeat(80));
      });

      it("round-trips household settings and flag toggles", async () => {
        await admin.updateAdminSettings(db.db, {
          clan_name: "  Lundstedt  ",
          latitude: "47.6",
          longitude: "-122.3",
          weather_units: "imperial",
          tasks_enable_categories: false,
        });
        let settings = await admin.getAdminSettings(db.db);
        expect(settings.clan_name).toBe("Lundstedt");
        expect(settings.latitude).toBe("47.6");
        expect(settings.weather_units).toBe("imperial");
        expect(settings.tasks_enable_categories).toBe(false);

        // Empty lat/lon clears the stored location
        await admin.updateAdminSettings(db.db, { latitude: "", longitude: "" });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.latitude).toBeNull();
        expect(settings.longitude).toBeNull();

        // Invalid units fall back to metric
        await admin.updateAdminSettings(db.db, { weather_units: "kelvin" });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.weather_units).toBe("metric");
      });

      it("round-trips the holiday look-ahead and clamps bad values", async () => {
        await admin.updateAdminSettings(db.db, { holiday_lookahead_days: 90 });
        let settings = await admin.getAdminSettings(db.db);
        expect(settings.holiday_lookahead_days).toBe(90);

        await admin.updateAdminSettings(db.db, { holiday_lookahead_days: 5000 });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.holiday_lookahead_days).toBe(3650);

        await admin.updateAdminSettings(db.db, { holiday_lookahead_days: 0 });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.holiday_lookahead_days).toBe(1);
      });

      it("round-trips speech rate and falls back on bad stored values", async () => {
        await admin.updateAdminSettings(db.db, { speech_rate: 0.75 });
        let settings = await admin.getAdminSettings(db.db);
        expect(settings.speech_rate).toBe(0.75);

        await admin.updateAdminSettings(db.db, { speech_rate: 2 });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.speech_rate).toBe(1.5);

        await admin.updateAdminSettings(db.db, { speech_rate: 0.1 });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.speech_rate).toBe(0.5);

        await admin.updateAdminSettings(db.db, { speech_rate: "fast" as unknown as number });
        settings = await admin.getAdminSettings(db.db);
        expect(settings.speech_rate).toBe(1);

        await setSetting(db.db, "speech_rate", "9", 1);
        settings = await admin.getAdminSettings(db.db);
        expect(settings.speech_rate).toBe(1);
      });
    });

    describe("module toggles", () => {
      it("setModuleEnabled flips the global flag", async () => {
        await db.db.insert(s.modules).values({ name: "calendar", enabled: true }).run();
        await admin.setModuleEnabled(db.db, "calendar", false);
        const row = await db.db.select().from(s.modules).where(eq(s.modules.name, "calendar")).get();
        expect(row?.enabled).toBe(false);
      });
    });

    describe("roles", () => {
      it("create validates name and shows normalized module grants", async () => {
        await expect(admin.createRole(db.db, "", [])).rejects.toMatchObject({ status: 400 });

        const role = await admin.createRole(db.db, "Chores", [
          { name: "tasks", enabled: false, caps: { create: false } },
        ]);
        expect(role.id).toBeGreaterThan(0);
        expect(role.name).toBe("Chores");
        const taskGrant = role.modules.find((m) => m.name === "tasks");
        expect(taskGrant?.enabled).toBe(false);
        // Caps always merge over the defaults for that module
        expect(taskGrant?.caps.assign_self).toBe(true);
        expect(taskGrant?.caps.create).toBe(false);
        // All four role modules are normalized onto the role
        expect(role.modules.map((m) => m.name).sort()).toEqual(["calendar", "lists", "meal-plan", "tasks"]);

        await expect(admin.createRole(db.db, "Chores", [])).rejects.toMatchObject({
          status: 400,
          message: "A role with that name already exists",
        });
      });

      it("listRoles/getRole/updateRole/deleteRole round-trip", async () => {
        const role = await admin.createRole(db.db, "Read Only", [
          { name: "tasks", enabled: true },
        ]);
        const listed = await admin.listRoles(db.db);
        expect(listed.map((r) => r.name)).toContain("Read Only");

        const fetched = await admin.getRole(db.db, role.id);
        expect(fetched?.name).toBe("Read Only");

        // Rename + replace grants (normalized back to ALL role modules; unlisted
// modules return to their defaults, exactly like the container)
        const updated = await admin.updateRole(db.db, role.id, {
          name: "Read Only v2",
          modules: [{ name: "lists", enabled: true, caps: { add_items: true } }],
        });
        expect(updated?.name).toBe("Read Only v2");
        expect(updated?.modules.map((m) => m.name).sort()).toEqual(["calendar", "lists", "meal-plan", "tasks"]);
        const listsGrant = updated?.modules.find((m) => m.name === "lists");
        expect(listsGrant?.enabled).toBe(true);
        expect(listsGrant?.caps.add_items).toBe(true);
        const tasksGrant = updated?.modules.find((m) => m.name === "tasks");
        expect(tasksGrant?.enabled).toBe(true); // defaulted when not supplied
        expect(tasksGrant?.caps.create).toBe(true);

        // Rename clash guarded
        await admin.createRole(db.db, "Other", []);
        await expect(
          admin.updateRole(db.db, role.id, { name: "Other" })
        ).rejects.toMatchObject({ status: 400 });

        await admin.deleteRole(db.db, role.id);
        expect(await admin.getRole(db.db, role.id)).toBeNull();
        await expect(admin.deleteRole(db.db, role.id)).rejects.toMatchObject({ status: 404 });
      });

      // Capability rules came from the shared ROLE_CAPABILITIES catalog
      it("caps recorded from body are respected, defaults preserved", async () => {
        const role = await admin.createRole(db.db, "Caps", [
          { name: "meal-plan", enabled: true, caps: {} },
        ]);
        const grant = role.modules.find((m) => m.name === "meal-plan");
        expect(grant?.caps).toEqual({ edit: true });
      });
    });

    describe("members", () => {
      it("createMember hashes passwords and hides them via publicUser", async () => {
        await expect(admin.createMember(db.db, { name: "" })).rejects.toMatchObject({
          status: 400,
        });

        const member = (await admin.createMember(db.db, {
          name: "Ada",
          is_admin: true,
          password: "Secret123!",
        }))!;
        expect(member.id).toBeGreaterThan(0);
        expect(member.name).toBe("Ada");
        expect(member.is_admin).toBe(true);
        expect(JSON.stringify(member)).not.toContain("Secret123!");

        const row = await db.db.select().from(s.users).all();
        expect(verifyPassword("Secret123!", row[0].passwordHash)).toBe(true);
      });

      it("updateMember edits fields, clears role when sent as null, and resets the password", async () => {
        const member = (await admin.createMember(db.db, { name: "Bob" }))!;
        const updated = await admin.updateMember(db.db, member.id, {
          name: "Bobby",
          birthday: "2015-06-01",
          role_id: null,
        });
        expect(updated?.name).toBe("Bobby");
        expect(updated?.birthday).toBe("2015-06-01");

        await admin.updateMember(db.db, member.id, { password: "Newpass123!" });
        const row = await db.db.select().from(s.users).all();
        expect(verifyPassword("Newpass123!", row[0].passwordHash)).toBe(true);

        await expect(admin.updateMember(db.db, 9999, {})).rejects.toMatchObject({
          status: 404,
        });
      });

      it("theme defaults to system, round-trips, and rejects junk", async () => {
        const member = (await admin.createMember(db.db, { name: "Themed" }))!;
        expect(member.theme).toBe("system");

        for (const theme of ["light", "dark"] as const) {
          const updated = await admin.updateMember(db.db, member.id, { theme });
          expect(updated?.theme).toBe(theme);
        }

        // An unknown value falls back rather than storing something the client
        // can't render, and omitting theme on a later save keeps the current one.
        const bad = await admin.updateMember(db.db, member.id, { theme: "neon" });
        expect(bad?.theme).toBe("system");
        await admin.updateMember(db.db, member.id, { theme: "dark" });
        const untouched = await admin.updateMember(db.db, member.id, { name: "Renamed" });
        expect(untouched?.theme).toBe("dark");

        // Wall/system accounts are created by the device flow, never here.
        const person = (await admin.createMember(db.db, {
          name: "kiosk",
          is_kiosk: true,
          system_account: true,
          theme: "dark",
        }))!;
        expect(person.is_kiosk).toBe(false);
        expect(person.system_account).toBe(false);
        expect(person.theme).toBe("dark");

        const unchanged = (await admin.updateMember(db.db, person.id, {
          is_kiosk: true,
          system_account: true,
        }))!;
        expect(unchanged.is_kiosk).toBe(false);
        expect(unchanged.system_account).toBe(false);
      });

      it("listMembers returns public users in id order", async () => {
        await admin.createMember(db.db, { name: "Zed" });
        await admin.createMember(db.db, { name: "Ari" });
        const members = await admin.listMembers(db.db);
        expect(members.map((m) => (m as { name: string }).name)).toEqual(["Zed", "Ari"]);
      });

      it("deleteMember clears task_assignees then removes the user", async () => {
        const a = (await admin.createMember(db.db, { name: "Del" }))!;
        const b = (await admin.createMember(db.db, { name: "Keep" }))!;
        const [t] = await db.db
          .insert(s.tasks)
          .values({ name: "Chore" })
          .returning()
          .all();
        await db.db.insert(s.taskAssignees).values({ taskId: t.id, userId: a.id }).run();
        await db.db.insert(s.taskAssignees).values({ taskId: t.id, userId: b.id }).run();

        await admin.deleteMember(db.db, a.id);
        expect(await db.db.select().from(s.users).all()).toHaveLength(1);
        const left = await db.db.select().from(s.taskAssignees).all();
        expect(left.map((r) => r.userId)).toEqual([b.id]);
      });
    });

    describe("per-member module access", () => {
      it("sets, toggles, and clears overrides via null", async () => {
        const member = (await admin.createMember(db.db, { name: "Kid" }))!;
        await admin.setMemberModules(db.db, member.id, "calendar", true);
        expect((await admin.getMemberModules(db.db, member.id)).overrides).toEqual({ calendar: true });

        await admin.setMemberModules(db.db, member.id, "calendar", false);
        expect((await admin.getMemberModules(db.db, member.id)).overrides).toEqual({ calendar: false });

        await admin.setMemberModules(db.db, member.id, "calendar", null);
        expect(await admin.getMemberModules(db.db, member.id)).toEqual({ overrides: {} });
      });

      it("memberExists guards missing members with 404", async () => {
        const member = (await admin.createMember(db.db, { name: "Exists" }))!;
        await expect(admin.memberExists(db.db, member.id)).resolves.toMatchObject({ id: member.id });
        await expect(admin.memberExists(db.db, 9999)).rejects.toMatchObject({ status: 404 });
      });
    });
  });
}