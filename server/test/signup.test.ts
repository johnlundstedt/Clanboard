import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { and, eq } from "drizzle-orm";
import {
  activateOwnerOnFirstLogin,
  memberEnabledModules,
  verifyCredentials,
} from "../src/core/auth.js";
import { assertClanWritable, getClanAccess } from "../src/core/clan-status.js";
import {
  DEFAULT_MODULE_NAMES,
  ensureDefaultModulesForAllClans,
  type DbClient,
} from "../src/core/db.js";
import { normalizeBillingEmail, signupClan } from "../src/core/signup.js";
import {
  billingIdentities,
  clans,
  membersRoles,
  modules,
  users,
} from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`clan signup (${backend.name})`, () => {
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

    const valid = {
      clan_name: "Smiths",
      billing_email: "Owner@Example.com",
      admin_name: "Ada",
    };

    async function counts() {
      const clanRows = await db.db.select().from(clans).all();
      const identities = await db.db.select().from(billingIdentities).all();
      const adminRows = await db.db
        .select()
        .from(users)
        .where(eq(users.email, "owner@example.com"))
        .all();
      return { clans: clanRows.length, identities: identities.length, admins: adminRows.length };
    }

    it("normalizes billing emails", () => {
      expect(normalizeBillingEmail("  Owner@Example.COM ")).toBe("owner@example.com");
      expect(() => normalizeBillingEmail("not-an-email")).toThrow("Invalid billing email");
    });

    it("creates the clan, pending billing identity, owner, modules, and roles together", async () => {
      const result = await signupClan(db.db, valid);

      expect(result.clan).toMatchObject({ name: "Smiths" });
      expect(result.clan).not.toHaveProperty("slug");
      expect(result.billing).toMatchObject({ email: "owner@example.com", clanId: result.clan.id });
      expect(result.admin).toMatchObject({
        name: "Ada",
        email: "owner@example.com",
        is_admin: true,
        login_enabled: true,
        must_change_password: true,
      });
      expect(result.admin).not.toHaveProperty("password_hash");
      expect(result.temporaryPassword).toBeTruthy();

      const identity = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get();
      expect(identity).toMatchObject({
        verifiedAt: null,
        trialStartedAt: null,
        trialEndsAt: null,
      });

      const loggedIn = await verifyCredentials(
        db.db,
        "owner@example.com",
        result.temporaryPassword
      );
      expect(loggedIn.clan_id).toBe(result.clan.id);

      const moduleRows = await db.db
        .select()
        .from(modules)
        .where(eq(modules.clanId, result.clan.id))
        .all();
      expect(moduleRows.map((m) => m.name).sort()).toEqual([...DEFAULT_MODULE_NAMES].sort());
      expect(moduleRows.every((m) => m.enabled)).toBe(true);
      expect(
        (
          await memberEnabledModules(
            db.db,
            { id: result.admin.id, is_admin: true, role_id: null },
            result.clan.id
          )
        ).sort()
      ).toEqual([...DEFAULT_MODULE_NAMES].sort());

      const roleRows = await db.db
        .select()
        .from(membersRoles)
        .where(eq(membersRoles.clanId, result.clan.id))
        .all();
      expect(roleRows.map((role) => role.name).sort()).toEqual(
        ["Parent", "Older Kids", "Younger Kids", "Kiosk"].sort()
      );
      expect(await counts()).toEqual({ clans: 2, identities: 1, admins: 1 });
    });

    it("backfills missing module rows without overwriting disabled modules", async () => {
      const result = await signupClan(db.db, valid);
      await db.db.delete(modules).where(eq(modules.clanId, result.clan.id)).run();
      await ensureDefaultModulesForAllClans(db.db);
      await db.db
        .update(modules)
        .set({ enabled: false })
        .where(and(eq(modules.clanId, result.clan.id), eq(modules.name, "calendar")))
        .run();

      await ensureDefaultModulesForAllClans(db.db);

      const moduleRows = await db.db
        .select()
        .from(modules)
        .where(eq(modules.clanId, result.clan.id))
        .all();
      expect(moduleRows.map((m) => m.name).sort()).toEqual([...DEFAULT_MODULE_NAMES].sort());
      expect(moduleRows.find((m) => m.name === "calendar")?.enabled).toBe(false);
      expect(
        moduleRows.filter((m) => m.name !== "calendar").every((m) => m.enabled)
      ).toBe(true);
    });

    it("activates the trial on the owner's first successful login", async () => {
      const result = await signupClan(db.db, valid);
      const before = await getClanAccess(db.db, result.clan.id);
      expect(before).toMatchObject({
        verified: false,
        readOnly: true,
        readOnlyReason: "unverified",
      });
      expect(before.trialEndsAt).toBeNull();

      await expect(
        verifyCredentials(db.db, "owner@example.com", "wrong-password")
      ).rejects.toMatchObject({ status: 401 });
      const identityBefore = (await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get())!;
      expect(identityBefore.verifiedAt).toBeNull();

      const user = await verifyCredentials(db.db, "owner@example.com", result.temporaryPassword);
      await activateOwnerOnFirstLogin(db.db, user);

      const identity = (await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get())!;
      expect(identity.verifiedAt).toBeTruthy();
      expect(identity.trialStartedAt).toBe(identity.verifiedAt);
      expect(Date.parse(identity.trialEndsAt!)).toBeGreaterThan(Date.now());

      const clan = (await db.db.select().from(clans).where(eq(clans.id, result.clan.id)).get())!;
      expect(clan.billingStatus).toBe("trialing");
      const after = await getClanAccess(db.db, result.clan.id);
      expect(after).toMatchObject({ verified: true, readOnly: false, readOnlyReason: null });
      await expect(assertClanWritable(db.db, result.clan.id)).resolves.toMatchObject({
        verified: true,
      });
    });

    it("leaves an already-activated clan unchanged on later logins", async () => {
      const result = await signupClan(db.db, valid);
      const user = await verifyCredentials(db.db, "owner@example.com", result.temporaryPassword);
      await activateOwnerOnFirstLogin(db.db, user);
      const before = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get();
      await activateOwnerOnFirstLogin(db.db, user);

      const after = await db.db
        .select()
        .from(billingIdentities)
        .where(eq(billingIdentities.id, result.billing.id))
        .get();
      expect(after).toEqual(before);
    });

    it("refuses a second trial for an email that already started one", async () => {
      const first = await signupClan(db.db, valid);
      const user = await verifyCredentials(db.db, "owner@example.com", first.temporaryPassword);
      await activateOwnerOnFirstLogin(db.db, user);
      const before = await counts();

      await expect(
        signupClan(db.db, {
          ...valid,
          clan_name: "Second",
          admin_name: "Grace",
        })
      ).rejects.toMatchObject({ status: 402, upgrade_path: "checkout" });
      expect(await counts()).toEqual(before);
    });

    it("rejects duplicate owner emails and invalid input without partial rows", async () => {
      await signupClan(db.db, valid);
      const before = await counts();

      await expect(
        signupClan(db.db, {
          ...valid,
          clan_name: "Other",
          billing_email: "OWNER@example.com",
          admin_name: "Grace",
        })
      ).rejects.toMatchObject({ status: 409 });
      await expect(signupClan(db.db, { ...valid, billing_email: null })).rejects.toMatchObject({
        status: 400,
      });
      await expect(signupClan(db.db, { ...valid, clan_name: "  " })).rejects.toMatchObject({
        status: 400,
      });

      expect(await counts()).toEqual(before);
    });

    it("enforces globally unique normalized owner emails across clans", async () => {
      const before = await counts();
      await db.db
        .insert(users)
        .values({
          clanId: 1,
          name: "Existing",
          email: "taken@example.com",
          isAdmin: true,
          loginEnabled: true,
        })
        .run();

      await expect(
        signupClan(db.db, {
          ...valid,
          clan_name: "Taken",
          billing_email: " TAKEN@Example.COM ",
          admin_name: "Grace",
        })
      ).rejects.toMatchObject({ status: 409 });
      expect(await counts()).toEqual(before);
    });

    it("rolls back the clan, billing identity, admin, modules, and roles when insertion fails", async () => {
      const before = await counts();
      const rejectingDb = {
        ...db,
        db: new Proxy(db.db, {
          get(target, prop) {
            if (prop === "insert") {
              return (table: unknown) =>
                table === users
                  ? (target as any).insert(users).values({
                      clanId: 1,
                      name: null as never,
                      email: "rollback@example.com",
                    })
                  : (target as any).insert(table);
            }
            const value = Reflect.get(target, prop, target);
            return typeof value === "function" ? value.bind(target) : value;
          },
        }) as TestDatabase["db"],
      };

      await expect(
        signupClan(rejectingDb as unknown as DbClient, {
          ...valid,
          billing_email: "rollback@example.com",
        })
      ).rejects.toThrow();
      expect(await counts()).toEqual(before);
    });
  });
}
