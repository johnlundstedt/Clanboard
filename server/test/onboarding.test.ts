import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import { seedDefaultRoles } from "../src/core/admin.js";
import { verifyCredentials } from "../src/core/auth.js";
import { setSetting } from "../src/core/db.js";
import { initEmailConfig } from "../src/core/email.js";
import { completeOnboarding } from "../src/core/onboarding.js";
import { billingIdentities, clans, kioskDevices, users } from "../src/schema.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

for (const backend of backends) {
  describe(`onboarding (${backend.name})`, () => {
    let db: TestDatabase;
    let ownerId: number;
    let sent: Array<{ to: string; subject: string; text: string }>;

    function temporaryPassword(text: string): string {
      return /Your temporary password is:\s*\n\s*\n\s+(\S+)/.exec(text)?.[1] ?? "";
    }

    async function seed() {
      const now = new Date().toISOString();
      const future = new Date(Date.now() + 60_000 * 60 * 24).toISOString();
      await db.db
        .update(clans)
        .set({ onboardingCompletedAt: null, billingStatus: "trialing", operationalStatus: "active" })
        .where(eq(clans.id, 1))
        .run();
      await db.db.insert(billingIdentities).values({
        email: "owner@example.test",
        clanId: 1,
        verifiedAt: now,
        trialStartedAt: now,
        trialEndsAt: future,
      }).run();
      const [owner] = await db.db.insert(users).values({
        clanId: 1,
        name: "Owner",
        email: "owner@example.test",
        passwordHash: "owner-hash",
        isAdmin: true,
        loginEnabled: true,
      }).returning().all();
      ownerId = owner.id;
      await seedDefaultRoles(db.db, 1);
      await setSetting(db.db, "resend_api_key", "re_test", 1);
    }

    async function counts() {
      const members = await db.db.select().from(users).all();
      const clan = await db.db.select().from(clans).where(eq(clans.id, 1)).get();
      return { members: members.length, completed: !!clan?.onboardingCompletedAt };
    }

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
      sent = [];
      initEmailConfig({ resendApiKey: null });
      await seed();
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: { body?: string }) => {
          sent.push(JSON.parse(init?.body ?? "{}") as { to: string; subject: string; text: string });
          return { ok: true } as Response;
        })
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
      initEmailConfig({ resendApiKey: null });
    });

    const validMembers = [
      { name: "Parent Two", role: "Parent", login_enabled: true, email: "parent@example.test" },
      { name: "Kid", role: "Younger Kids", login_enabled: false, birthday: "2015-04-03" },
    ];

    it("commits the member batch, completes onboarding, and mails login members", async () => {
      const result = await completeOnboarding(
        db.db,
        { members: validMembers, wall_display: null },
        1,
        ownerId
      );

      expect(result.ok).toBe(true);
      expect(result.members_created).toBe(2);
      expect(result.email_failures).toEqual([]);
      expect(result.wall_display).toBeNull();
      expect(JSON.stringify(result)).not.toContain("temporary");
      expect(JSON.stringify(result)).not.toContain("password");
      expect(await counts()).toEqual({ members: 3, completed: true });

      const created = await db.db.select().from(users).where(eq(users.clanId, 1)).orderBy(users.id).all();
      const parent = created.find((user) => user.name === "Parent Two")!;
      const kid = created.find((user) => user.name === "Kid")!;
      expect(parent).toMatchObject({ isAdmin: false, loginEnabled: true, mustChangePassword: true });
      expect(kid).toMatchObject({ isAdmin: false, loginEnabled: false, passwordHash: null, email: null, birthday: "2015-04-03" });

      expect(sent.map((message) => message.subject)).toEqual([
        "Welcome to Clanboard!",
        "Your Clanboard temporary password",
      ]);
      const password = temporaryPassword(sent[1].text);
      expect(password).toBeTruthy();
      expect((await verifyCredentials(db.db, "parent@example.test", password)).id).toBe(parent.id);
    });

    it("returns row errors and creates nothing for invalid or duplicate rows", async () => {
      const before = await counts();
      await expect(
        completeOnboarding(
          db.db,
          {
            members: [
              { name: "Owner Clone", role: "Parent", login_enabled: true, email: "OWNER@example.test" },
              { name: "Bad Date", role: "Parent", birthday: "04/03/2015" },
              { name: "Bad Role", role: "Kiosk" },
              { name: "Dup One", role: "Parent", login_enabled: true, email: "dup@example.test" },
              { name: "Dup Two", role: "Parent", login_enabled: true, email: "dup@example.test" },
            ],
          },
          1,
          ownerId
        )
      ).rejects.toMatchObject({
        status: 400,
        errors: expect.arrayContaining([
          expect.objectContaining({ row: 0, field: "email" }),
          expect.objectContaining({ row: 1, field: "birthday" }),
          expect.objectContaining({ row: 2, field: "role" }),
          expect.objectContaining({ row: 4, field: "email" }),
        ]),
      });
      expect(await counts()).toEqual(before);
      expect(sent).toEqual([]);
    });

    it("keeps accounts and reports failed delivery without returning passwords", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: false, text: async () => "down" }) as Response)
      );
      const result = await completeOnboarding(
        db.db,
        {
          members: [
            { name: "Parent Two", role: "Parent", login_enabled: true, email: "parent@example.test" },
            { name: "Kid", role: "Younger Kids" },
          ],
        },
        1,
        ownerId
      );

      expect(result.email_failures).toEqual([
        expect.objectContaining({ email: "parent@example.test", error: expect.any(String) }),
      ]);
      expect(result.members_created).toBe(2);
      expect(JSON.stringify(result)).not.toContain("password");
      expect(await counts()).toEqual({ members: 3, completed: true });
    });

    it("creates an optional wall display and skips it when requested", async () => {
      const created = await completeOnboarding(
        db.db,
        { members: [], wall_display: { label: "Kitchen" } },
        1,
        ownerId
      );
      expect(created.wall_display).toMatchObject({
        device: { label: "Kitchen", status: "pending" },
        credential: {
          token: expect.any(String),
          code: expect.any(String),
          pairingUrl: expect.stringContaining("/app/kiosk/pair?token="),
        },
      });
      expect(await db.db.select().from(kioskDevices).all()).toHaveLength(1);

      await db.db.update(clans).set({ onboardingCompletedAt: null }).where(eq(clans.id, 1)).run();
      const skipped = await completeOnboarding(db.db, { members: [], wall_display: null }, 1, ownerId);
      expect(skipped.wall_display).toBeNull();
      expect(await db.db.select().from(kioskDevices).all()).toHaveLength(1);
    });

    it("rejects restricted clans before creating a wall display or members", async () => {
      await db.db
        .update(clans)
        .set({ operationalStatus: "suspended" })
        .where(eq(clans.id, 1))
        .run();
      const before = await counts();
      await expect(
        completeOnboarding(
          db.db,
          { members: validMembers, wall_display: { label: "Kitchen" } },
          1,
          ownerId
        )
      ).rejects.toMatchObject({ status: 403 });
      expect(await counts()).toEqual(before);
      expect(await db.db.select().from(kioskDevices).all()).toEqual([]);
      expect(sent).toEqual([]);
    });
  });
}
