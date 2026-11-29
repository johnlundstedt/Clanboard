import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { eq } from "drizzle-orm";
import * as s from "../src/schema.js";
import * as auth from "../src/core/auth.js";
import * as email from "../src/core/email.js";
import * as admin from "../src/core/admin.js";
import {
  applyMigrationStatements,
  migrationStatements as coreMigrationStatements,
} from "../src/core/migrations.js";
import {
  closeD1,
  makeD1Database,
  makeSqliteDatabase,
  type TestDatabase,
} from "./helpers/db.js";

// Login-managed members: email login, temporary passwords, forced password
// change, lockout, forgot-password, and admin unlock.

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

async function seedUser(
  db: TestDatabase,
  opts: {
    name: string;
    password?: string;
    email?: string;
    login_enabled?: boolean;
    is_admin?: boolean;
    is_kiosk?: boolean;
    system_account?: boolean;
  } = { name: "Ada" }
) {
  const [u] = await db.db
    .insert(s.users)
    .values({
      name: opts.name,
      email: opts.email ?? null,
      loginEnabled: opts.login_enabled ?? false,
      isAdmin: opts.is_admin ?? false,
      isKiosk: opts.is_kiosk ?? false,
      systemAccount: opts.system_account ?? false,
      passwordHash: opts.password ? auth.hashPassword(opts.password) : null,
    })
    .returning()
    .all();
  return u;
}

for (const backend of backends) {
  describe(`login + lockout (${backend.name})`, () => {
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

    it("managed members accumulate failed attempts and lock on the third", async () => {
      await seedUser(db, { name: "Ada", password: "right", email: "ada@x.io", login_enabled: true });

      await expect(auth.verifyCredentials(db.db, "ada@x.io", "wrong1")).rejects.toMatchObject({ status: 401 });
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "wrong2")).rejects.toMatchObject({ status: 401 });
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "wrong3")).rejects.toMatchObject({ status: 423 });

      const row = await db.db
        .select({
          locked: s.users.locked,
          failedAttempts: s.users.failedAttempts,
        })
        .from(s.users)
        .where(eq(s.users.email, "ada@x.io"))
        .get();
      expect(row?.locked).toBe(true);
      expect(row?.failedAttempts).toBe(0);
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "right")).rejects.toMatchObject({ status: 423 });
    });

    it("a successful login resets the attempt counter", async () => {
      await seedUser(db, { name: "Ada", password: "right", email: "ada@x.io", login_enabled: true });
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "wrong")).rejects.toMatchObject({ status: 401 });
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "wrong")).rejects.toMatchObject({ status: 401 });
      const ok = await auth.verifyCredentials(db.db, "ADA@X.IO", "right");
      expect(ok.id).toBeTruthy();
      const row = await db.db
        .select({ failedAttempts: s.users.failedAttempts })
        .from(s.users)
        .where(eq(s.users.email, "ada@x.io"))
        .get();
      expect(row?.failedAttempts).toBe(0);
    });

    it("locks login-capable admin, kiosk, and system accounts but rejects non-login accounts", async () => {
      const loginAccounts = [
        { name: "Admin", email: "admin@x.io", is_admin: true },
        { name: "Kiosk", email: "kiosk@x.io", is_kiosk: true },
        { name: "Sys", email: "sys@x.io", system_account: true },
      ];
      for (const account of loginAccounts) {
        await seedUser(db, { ...account, password: "pw", login_enabled: true });
        await expect(auth.verifyCredentials(db.db, account.email, "nope")).rejects.toMatchObject({
          status: 401,
        });
        await expect(auth.verifyCredentials(db.db, account.email, "nope")).rejects.toMatchObject({
          status: 401,
        });
        await expect(auth.verifyCredentials(db.db, account.email, "nope")).rejects.toMatchObject({
          status: 423,
        });
        await expect(auth.verifyCredentials(db.db, account.email, "pw")).rejects.toMatchObject({
          status: 423,
        });
        const row = await db.db
          .select({ locked: s.users.locked, failedAttempts: s.users.failedAttempts })
          .from(s.users)
          .where(eq(s.users.email, account.email))
          .get();
        expect(row?.locked).toBe(true);
        expect(row?.failedAttempts).toBe(0);
      }

      await seedUser(db, { name: "NoLogin", email: "nologin@x.io", password: "pw" });
      for (let i = 0; i < 3; i += 1) {
        await expect(auth.verifyCredentials(db.db, "nologin@x.io", "nope")).rejects.toMatchObject({
          status: 401,
        });
      }
      await expect(auth.verifyCredentials(db.db, "nologin@x.io", "pw")).rejects.toMatchObject({
        status: 401,
      });
      const noLogin = await db.db
        .select({ locked: s.users.locked, failedAttempts: s.users.failedAttempts })
        .from(s.users)
        .where(eq(s.users.email, "nologin@x.io"))
        .get();
      expect(noLogin?.locked).toBe(false);
      expect(noLogin?.failedAttempts).toBe(0);
    });

    it("authenticates by normalized email and never by display name", async () => {
      await seedUser(db, { name: "Alex", email: "alex@x.io", password: "first", login_enabled: true });
      await seedUser(db, {
        name: "Alex",
        email: "other-alex@x.io",
        password: "second",
        login_enabled: true,
      });

      await expect(auth.verifyCredentials(db.db, "Alex", "first")).rejects.toMatchObject({
        status: 401,
      });
      expect(await auth.verifyCredentials(db.db, "alex@x.io", "first")).toMatchObject({
        name: "Alex",
      });
      expect(await auth.verifyCredentials(db.db, "ALEX@X.IO", "first")).toMatchObject({
        name: "Alex",
      });
      expect(await auth.verifyCredentials(db.db, "other-alex@x.io", "second")).toMatchObject({
        name: "Alex",
      });
    });

    it("login returns the must_change_password flag for a temp-password member", async () => {
      await seedUser(db, {
        name: "Ada",
        password: "Temp1!aaaa",
        email: "ada@x.io",
        login_enabled: true,
      });
      await db.db
        .update(s.users)
        .set({ mustChangePassword: true })
        .where(eq(s.users.name, "Ada"))
        .run();
      const user = await auth.verifyCredentials(db.db, "ada@x.io", "Temp1!aaaa");
      expect(user.must_change_password).toBe(true);
    });

    it("unlockMember clears lock and attempt count; resetPassword rewrites the hash", async () => {
      const u = await seedUser(db, {
        name: "Ada",
        password: "Old1!aa",
        email: "ada@x.io",
        login_enabled: true,
      });
      await db.db
        .update(s.users)
        .set({ locked: true, failedAttempts: 2 })
        .where(eq(s.users.id, u.id))
        .run();
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "Old1!aa")).rejects.toMatchObject({
        status: 423,
      });

      await admin.unlockMember(db.db, Number(u.id));
      const unlocked = await auth.verifyCredentials(db.db, "ada@x.io", "Old1!aa");
      expect(unlocked.locked).toBe(false);

      await auth.resetPassword(db.db, Number(u.id), "Temp2!bbb");
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "Old1!aa")).rejects.toMatchObject({
        status: 401,
      });
      const forced = await auth.verifyCredentials(db.db, "ada@x.io", "Temp2!bbb");
      expect(forced.must_change_password).toBe(true);
      expect(forced.locked).toBe(false);
    });

    it("forgot-password lookups use normalized email and ignore non-login accounts", async () => {
      await seedUser(db, {
        name: "Ada",
        email: "ada@x.io",
        password: "pw",
        login_enabled: true,
      });
      await seedUser(db, {
        name: "Admin",
        email: "admin@x.io",
        password: "pw",
        is_admin: true,
        login_enabled: true,
      });
      await seedUser(db, { name: "Disabled", email: "disabled@x.io", password: "pw" });
      await seedUser(db, { name: "No Hash", email: "nohash@x.io", login_enabled: true });
      await seedUser(db, { name: "No Email", password: "pw", login_enabled: true });

      expect(await auth.findLoginUser(db.db, "ADA@X.IO")).toEqual({
        id: expect.any(Number),
        clan_id: 1,
        email: "ada@x.io",
      });
      expect(await auth.findLoginUser(db.db, "admin@x.io")).toMatchObject({
        email: "admin@x.io",
      });
      expect(await auth.findLoginUser(db.db, "Ada")).toBeNull();
      expect(await auth.findLoginUser(db.db, "other@x.io")).toBeNull();
      expect(await auth.findLoginUser(db.db, "disabled@x.io")).toBeNull();
      expect(await auth.findLoginUser(db.db, "nohash@x.io")).toBeNull();
      expect(await auth.findLoginUser(db.db, "No Email")).toBeNull();
    });

    it("forgot-password reset rewrites credentials and clears lockout only for login-capable accounts", async () => {
      const u = await seedUser(db, {
        name: "Ada",
        email: "ada@x.io",
        password: "Oldpass1!",
        login_enabled: true,
      });
      await db.db
        .update(s.users)
        .set({ locked: true, failedAttempts: 3 })
        .where(eq(s.users.id, u.id))
        .run();
      await expect(auth.verifyCredentials(db.db, "ada@x.io", "Oldpass1!")).rejects.toMatchObject({
        status: 423,
      });

      const match = await auth.findLoginUser(db.db, "ADA@x.io");
      expect(match).toMatchObject({ email: "ada@x.io" });
      await auth.resetPassword(db.db, match!.id, "Newpass1!");
      expect(await auth.verifyCredentials(db.db, "ada@x.io", "Newpass1!")).toMatchObject({
        locked: false,
        must_change_password: true,
      });

      const noEmail = await seedUser(db, { name: "No Email", password: "Oldpass1!" });
      expect(await auth.findLoginUser(db.db, "No Email")).toBeNull();
      await expect(auth.verifyCredentials(db.db, "No Email", "Oldpass1!")).rejects.toMatchObject({
        status: 401,
      });
    });

    it("password policy: at least 8 chars, upper + lower + symbol", () => {
      expect(auth.validateNewPassword("Ab1!cdef")).toBeNull();
      expect(auth.validateNewPassword("abcdefgh")).toContain("uppercase");
      expect(auth.validateNewPassword("ABCDEFGH")).toContain("lowercase");
      expect(auth.validateNewPassword("Abcdefgh")).toContain("symbol");
      expect(auth.validateNewPassword("Ab1!cd")).toContain("at least 8");
      expect(auth.validateNewPassword(undefined)).toBeTruthy();

      for (let i = 0; i < 5; i += 1) {
        const pw = auth.generateTemporaryPassword();
        expect(pw.length).toBeGreaterThanOrEqual(8);
        expect(auth.validateNewPassword(pw)).toBeNull();
      }
    });

    it("createMember with login enabled requires an email, validates the password, and never leaks", async () => {
      await expect(admin.createMember(db.db, { name: "Eva", login_enabled: true })).rejects.toMatchObject({
        status: 400,
      });
      await expect(
        admin.createMember(db.db, { name: "Eva", login_enabled: true, email: "not-an-email" })
      ).rejects.toMatchObject({ status: 400 });
      await expect(
        admin.createMember(db.db, { name: "Eva", password: "short", email: "eva@x.io", login_enabled: true })
      ).rejects.toMatchObject({ status: 400 });

      const members = await admin.listMembers(db.db);
      expect(members.length).toBe(0);
    });

    it("createMember and updateMember reject globally duplicated normalized emails", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => ({ ok: true }) as Response)
      );
      await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_x" }).run();
      await admin.createMember(db.db, {
        name: "Eva",
        email: "eva@x.io",
        password: "Strong1!",
        login_enabled: true,
      });
      const expected = {
        status: 409,
        message: "That email is already registered to another member",
        field: "email",
        code: "email_taken",
      };

      await expect(
        admin.createMember(db.db, {
          name: "Eva Two",
          email: "EVA@X.IO",
          password: "Strong1!",
          login_enabled: true,
        })
      ).rejects.toMatchObject(expected);
      const [other] = await db.db.insert(s.users).values({ name: "Other" }).returning().all();
      await expect(
        admin.updateMember(db.db, Number(other.id), {
          email: "eva@x.io",
          password: "Strong1!",
          login_enabled: true,
        })
      ).rejects.toMatchObject(expected);
      vi.unstubAllGlobals();
    });

    it("createMember allows non-login members without an email", async () => {
      const member = (await admin.createMember(db.db, { name: "No Email" }))!;
      expect(member).toMatchObject({ name: "No Email", email: null, login_enabled: false });
      const row = await db.db.select().from(s.users).where(eq(s.users.id, Number(member.id))).get();
      expect(row?.email).toBeNull();
      expect(row?.passwordHash).toBeNull();
    });

    it("createMember with login enabled + email configured generates a temp password and mails it", async () => {
      const sent: Array<{ to: string; subject: string; text: string }> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: { body?: string }) => {
          sent.push(JSON.parse(init?.body ?? "{}") as { to: string; subject: string; text: string });
          return { ok: true } as Response;
        })
      );
      await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_xxx" }).run();
      await db.db.insert(s.settings).values({ key: "site_url", value: "https://clanboard.app" }).run();

      const member = (await admin.createMember(db.db, { name: "Eva", email: "eva@x.io", login_enabled: true }))!;
      expect(member.login_enabled).toBe(true);
      expect(member.email).toBe("eva@x.io");
      expect(member.must_change_password).toBe(true);
      expect(member).not.toHaveProperty("password_hash");

      // Two emails: welcome + temporary password; the temp password parsed from
      // the message is valid and signs in with a forced change.
      const subjects = sent.map((m) => m.subject);
      expect(subjects).toEqual(["Welcome to Clanboard!", expect.stringContaining("temporary password")]);
      const matches = /Your temporary password is:\s+\n\s+(\S+)/.exec(sent[1].text ?? "");
      const pw = matches?.[1] ?? "";
      expect(auth.validateNewPassword(pw)).toBeNull();

      const user = await auth.verifyCredentials(db.db, "eva@x.io", pw);
      expect(user.must_change_password).toBe(true);
      vi.unstubAllGlobals();
    });

    it("updateMember mails welcome (+ temp password) when enabling login", async () => {
      const sent: Array<{ to: string; subject: string; text: string }> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: { body?: string }) => {
          sent.push(JSON.parse(init?.body ?? "{}") as { to: string; subject: string; text: string });
          return { ok: true } as Response;
        })
      );
      await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_x" }).run();

      // Password-less member: welcome + temporary password, forced change.
      const [plain] = await db.db.insert(s.users).values({ name: "Eva" }).returning().all();
      const updated = (await admin.updateMember(db.db, Number(plain.id), {
        email: "eva@x.io",
        login_enabled: true,
      }))!;
      expect(updated.login_enabled).toBe(true);
      expect(updated.must_change_password).toBe(true);
      expect(sent.map((m) => m.subject)).toEqual([
        "Welcome to Clanboard!",
        expect.stringContaining("temporary password"),
      ]);

      // Member who already has a password: welcome email only, password kept.
      const [noah] = await db.db
        .insert(s.users)
        .values({ name: "Noah", passwordHash: auth.hashPassword("Oldpass1!") })
        .returning()
        .all();
      const before = (await db.db.select().from(s.users).where(eq(s.users.id, Number(noah.id))).get())!;
      sent.length = 0;
      const updated2 = (await admin.updateMember(db.db, Number(noah.id), {
        email: "noah@x.io",
        login_enabled: true,
      }))!;
      expect(updated2.must_change_password).toBe(false);
      expect(sent.map((m) => m.subject)).toEqual(["Welcome to Clanboard!"]);
      const after = (await db.db.select().from(s.users).where(eq(s.users.id, Number(noah.id))).get())!;
      expect(after.passwordHash).toBe(before.passwordHash);

      // No API key configured → explicit failure:
      const [plain2] = await db.db.insert(s.users).values({ name: "Ivo" }).returning().all();
      await db.db.delete(s.settings).where(eq(s.settings.key, "resend_api_key")).run();
      await expect(
        admin.updateMember(db.db, Number(plain2.id), { email: "ivo@x.io", login_enabled: true })
      ).rejects.toMatchObject({ status: 400 });
      vi.unstubAllGlobals();
    });

    it("email helpers refuse to send without a configured key", async () => {
      await expect(email.sendEmail(db.db, { to: "x@x.io", subject: "s", text: "t" })).rejects.toMatchObject({
        status: 400,
      });
      await expect(email.emailConfigured(db.db)).resolves.toBe(false);
      await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_x" }).run();
      await expect(email.emailConfigured(db.db)).resolves.toBe(true);
    });

    it("RESEND_API_KEY passed at boot (initEmailConfig) wins over the DB setting", async () => {
      await db.db.delete(s.settings).where(eq(s.settings.key, "resend_api_key")).run();
      await expect(email.emailConfigured(db.db)).resolves.toBe(false);

      const auths: string[] = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: { headers?: Record<string, string> }) => {
          auths.push(init?.headers?.Authorization ?? "");
          return { ok: true } as Response;
        })
      );

      // Config binding enables sending without any DB row…
      email.initEmailConfig({ resendApiKey: "re_cfgkey" });
      await email.sendEmail(db.db, { to: "x@x.io", subject: "s", text: "t" });
      expect(auths).toEqual(["Bearer re_cfgkey"]);

      // …and overrides a stale legacy admin-settings value.
      await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_stale" }).run();
      auths.length = 0;
      await email.sendEmail(db.db, { to: "x@x.io", subject: "s", text: "t" });
      expect(auths).toEqual(["Bearer re_cfgkey"]);

      email.initEmailConfig({ resendApiKey: null });
      vi.unstubAllGlobals();
    });

    it("resetMemberPassword mails a fresh temp password and forces a change on sign-in", async () => {
      const sent: Array<{ to: string; subject: string; text: string }> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn(async (_url: string, init: { body?: string }) => {
          sent.push(JSON.parse(init?.body ?? "{}") as { to: string; subject: string; text: string });
          return { ok: true } as Response;
        })
      );
      await db.db.insert(s.settings).values({ key: "resend_api_key", value: "re_x" }).run();
      const [james] = await db.db.insert(s.users).values({
        name: "James",
        email: "james@x.io",
        loginEnabled: true,
        passwordHash: auth.hashPassword("Oldpass1!"),
        locked: true,
        failedAttempts: 3,
      }).returning().all();

      const updated = (await admin.resetMemberPassword(db.db, Number(james.id)))!;
      expect(updated.must_change_password).toBe(true);
      expect(updated.locked).toBe(false);
      expect(sent).toHaveLength(1);
      expect(sent[0].to).toBe("james@x.io");
      expect(sent[0].subject).toContain("password has been reset");

      const pw = /Your temporary password is:\s+\n\s+(\S+)/.exec(sent[0].text ?? "")?.[1] ?? "";
      expect(auth.validateNewPassword(pw)).toBeNull();
      expect(JSON.stringify(updated)).not.toContain(pw);
      expect(JSON.stringify(updated)).not.toContain("password_hash");
      const user = await auth.verifyCredentials(db.db, "james@x.io", pw);
      expect(user.must_change_password).toBe(true);
      expect(user.locked).toBe(false);
      vi.unstubAllGlobals();
    });

    it("resetMemberPassword refuses a member without an email", async () => {
      const [luke] = await db.db.insert(s.users).values({ name: "Luke" }).returning().all();
      await expect(admin.resetMemberPassword(db.db, Number(luke.id))).rejects.toMatchObject({ status: 400 });
    });

    it("resetMemberPassword leaves credentials and lockout alone when email delivery fails", async () => {
      const hash = auth.hashPassword("Oldpass1!");
      const [james] = await db.db.insert(s.users).values({
        name: "James",
        email: "james@x.io",
        loginEnabled: true,
        passwordHash: hash,
        locked: true,
        failedAttempts: 4,
      }).returning().all();

      const errors: unknown[][] = [];
      const spy = vi.spyOn(console, "error").mockImplementation((...args) => { errors.push(args); });
      await expect(admin.resetMemberPassword(db.db, Number(james.id))).rejects.toMatchObject({ status: 400 });
      spy.mockRestore();

      const row = await db.db.select().from(s.users).where(eq(s.users.id, Number(james.id))).get();
      expect(row?.passwordHash).toBe(hash);
      expect(row?.locked).toBe(true);
      expect(row?.failedAttempts).toBe(4);
      expect(errors).toEqual([]);
      await expect(auth.verifyCredentials(db.db, "james@x.io", "Oldpass1!")).rejects.toMatchObject({
        status: 423,
      });
    });
  });
}

describe("migration idempotency (ALTER-gated)", () => {
  const backends2 = [
    { name: "sqlite", make: makeSqliteDatabase },
    { name: "d1", make: makeD1Database },
  ];

  for (const backend of backends2) {
    it(`re-applying the generated SQL is a no-op on a provisioned ${backend.name} db`, async () => {
      const testDb = await backend.make();
      const statements = (await coreMigrationStatements()).filter(
        (statement) => !statement.includes("slug")
      );
      // Fresh db already applied the SQL; applying idempotently again must be
      // safe: the ALTER-guard skips existing columns (a duplicate ADD COLUMN
      // would otherwise throw) and CREATEs are IF-NOT-EXISTS no-ops.
      await expect(applyMigrationStatements(testDb.raw, statements, { idempotent: true })).resolves
        .toBeGreaterThanOrEqual(0);
      const cols = await testDb.queryAll('PRAGMA table_info("users")');
      expect(cols.map((c) => String(c.name))).toEqual(
        expect.arrayContaining([
          "email",
          "login_enabled",
          "failed_attempts",
          "locked",
          "must_change_password",
        ])
      );
      await testDb.close();
    });
  }
});