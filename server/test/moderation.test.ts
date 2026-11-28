import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import * as s from "../src/schema.js";
import { hashPassword } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import { listClanAuditEntries, listInstanceAuditEntries } from "../src/core/audit.js";
import * as adminCore from "../src/core/admin.js";
import * as calendarCore from "../src/core/calendar.js";
import * as clansCore from "../src/core/clans.js";
import * as holidays from "../src/core/holidays.js";
import * as listsCore from "../src/core/lists.js";
import * as meals from "../src/core/mealplan.js";
import * as moderation from "../src/core/moderation.js";
import { signupClan } from "../src/core/signup.js";
import * as tasksCore from "../src/core/tasks.js";
import { closeD1, makeD1Database, makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";
import { checkRateLimit, resetRateLimits } from "../src/core/abuse.js";
import {
  createSecurity,
  getDb,
  getScope,
  readJson,
  requireWritableClan,
  respond,
} from "../src/web/helpers.js";
import { initSecurity, security } from "../src/web/security.js";
import { signOperatorSession, signSession } from "../src/web/session.js";
import { notifyCalendar } from "../src/web/events.js";

const SECRET = "test-moderation-secret";

afterAll(async () => {
  await closeD1();
});

afterEach(() => {
  moderation.configureModeration({ enabled: true });
  moderation.invalidateModerationCache();
});

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

for (const backend of backends) {
  describe(`content moderation (${backend.name})`, () => {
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
      moderation.invalidateModerationCache();
      moderation.configureModeration({ enabled: true });
    });

    async function seedClan(id: number, slug: string, name: string) {
      await db.db
        .insert(s.clans)
        .values({ id, slug, name })
        .onConflictDoUpdate({ target: s.clans.id, set: { slug, name } })
        .run();
    }

    async function seedAdmin(clanId: number, name: string) {
      const [row] = await db.db
        .insert(s.users)
        .values({
          clanId,
          name,
          isAdmin: true,
          passwordHash: await hashPassword("password1"),
          loginEnabled: true,
        })
        .returning()
        .all();
      return row;
    }

    it("creates the moderation and calendar flag tables on both backends", async () => {
      const termCols = await db.queryAll("PRAGMA table_info(moderation_terms)");
      const cacheCols = await db.queryAll("PRAGMA table_info(calendar_cache)");
      const names = termCols.map((row) => String(row.name));
      const cacheNames = cacheCols.map((row) => String(row.name));
      expect(names).toContain("scope");
      expect(names).toContain("clan_id");
      expect(names).toContain("kind");
      expect(names).toContain("normalized_term");
      expect(names).toContain("created_by_type");
      expect(names).toContain("updated_at");
      expect(cacheNames).toContain("summary_flagged");
      expect(cacheNames).toContain("location_flagged");
    });

    it("normalizes evasions and ignores harmless substrings", async () => {
      await seedClan(1, "one", "One");
      expect((await moderation.evaluateContent(db.db, 1, "D4MN!", "name")).allowed).toBe(false);
      expect((await moderation.evaluateContent(db.db, 1, "stuuupid", "name")).allowed).toBe(
        false
      );
      expect((await moderation.evaluateContent(db.db, 1, "shut   up", "name")).allowed).toBe(
        false
      );
      expect((await moderation.evaluateContent(db.db, 1, "damnation", "name")).allowed).toBe(
        true
      );
      expect((await moderation.evaluateContent(db.db, 1, "Clanboard", "name")).allowed).toBe(true);
    });

    it("respects allowlist precedence and clan scoping", async () => {
      await seedClan(1, "one", "One");
      await seedClan(2, "two", "Two");
      expect((await moderation.evaluateContent(db.db, 1, "D4MN", "name")).allowed).toBe(false);
      expect((await moderation.evaluateContent(db.db, 2, "D4MN", "name")).allowed).toBe(false);
      await moderation.addClanAllowTerm(db.db, 1, { type: "member", id: 1 }, "damn");
      expect((await moderation.evaluateContent(db.db, 1, "D4MN", "name")).allowed).toBe(true);
      expect((await moderation.evaluateContent(db.db, 2, "D4MN", "name")).allowed).toBe(false);
      await moderation.addGlobalBlockTerm(db.db, { type: "operator", id: 1 }, "banana");
      await moderation.addClanBlockTerm(db.db, 1, { type: "member", id: 1 }, "pizza");
      expect((await moderation.evaluateContent(db.db, 1, "banana", "name")).allowed).toBe(false);
      expect((await moderation.evaluateContent(db.db, 2, "banana", "name")).allowed).toBe(false);
      expect((await moderation.evaluateContent(db.db, 1, "pizza", "name")).allowed).toBe(false);
      expect((await moderation.evaluateContent(db.db, 2, "pizza", "name")).allowed).toBe(true);
      expect((await moderation.evaluateContent(db.db, 1, "damn asshole", "name")).allowed).toBe(
        false
      );
      expect((await moderation.evaluateContent(db.db, 2, "damn asshole", "name")).allowed).toBe(
        false
      );
    });

    it("caches policy per clan and invalidates on change", async () => {
      await seedClan(1, "one", "One");
      moderation.moderationCacheStats.loads = 0;
      await moderation.evaluateContent(db.db, 1, "hello family", "name");
      await moderation.evaluateContent(db.db, 1, "welcome", "name");
      expect(moderation.moderationCacheStats.loads).toBe(1);
      await moderation.addClanBlockTerm(db.db, 1, { type: "member", id: 1 }, "welcome");
      expect((await moderation.evaluateContent(db.db, 1, "welcome", "name")).allowed).toBe(false);
      expect(moderation.moderationCacheStats.loads).toBe(2);
    });

    it("returns a generic field descriptor without echoing the term", async () => {
      await seedClan(1, "one", "One");
      const result = await moderation.evaluateContent(db.db, 1, "d4mn", "task_name");
      expect(result.allowed).toBe(false);
      expect(result.field).toBe("task_name");
      expect(result.code).toBe(moderation.MODERATION_BLOCKED_CODE);
      expect(result.message).not.toMatch(/damn/i);
      await expect(
        moderation.assertContentAllowed(db.db, 1, "d4mn", "task_name")
      ).rejects.toMatchObject({
        status: 400,
        field: "task_name",
        code: moderation.MODERATION_BLOCKED_CODE,
      });
    });

    it("rejects long values predictably", async () => {
      await seedClan(1, "one", "One");
      const result = await moderation.evaluateContent(
        db.db,
        1,
        "a".repeat(moderation.MAX_MODERATED_TEXT_LENGTH + 1),
        "description"
      );
      expect(result).toMatchObject({
        allowed: false,
        field: "description",
        code: moderation.MODERATION_TOO_LONG_CODE,
      });
    });

    it("does not enforce writes while disabled", async () => {
      await seedClan(1, "one", "One");
      await moderation.addClanBlockTerm(db.db, 1, { type: "member", id: 1 }, "newterm");
      const before = await db.queryAll("SELECT COUNT(*) AS c FROM moderation_terms");
      moderation.configureModeration({ enabled: false });
      const result = await moderation.evaluateContent(db.db, 1, "d4mn", "name");
      expect(result.allowed).toBe(true);
      const after = await db.queryAll("SELECT COUNT(*) AS c FROM moderation_terms");
      expect(before[0]?.c).toBe(after[0]?.c);
    });

    it("rejects blocked writes without partial updates", async () => {
      await seedClan(1, "one", "One");
      const admin = await seedAdmin(1, "Ada");
      const beforeAudit = await listClanAuditEntries(db.db, 1);
      await expect(clansCore.setClanName(db.db, 1, "D4MN clan")).rejects.toMatchObject({
        status: 400,
        field: "clan_name",
      });
      expect((await db.queryAll("SELECT name FROM clans WHERE id = 1"))[0]?.name).toBe("One");
      await expect(
        tasksCore.createTask(db.db, admin as any, { name: "d4mn", description: "ok" }, 1)
      ).rejects.toMatchObject({ status: 400, field: "name" });
      expect(await db.queryAll("SELECT id FROM tasks")).toHaveLength(0);
      expect(await listClanAuditEntries(db.db, 1)).toHaveLength(beforeAudit.length);

      await moderation.configureModeration({ enabled: false });
      await tasksCore.createTask(db.db, admin as any, { name: "d4mn", description: "ok" }, 1);
      moderation.configureModeration({ enabled: true });
      expect(await db.queryAll("SELECT name FROM tasks WHERE name = 'd4mn'")).toHaveLength(1);
    });

    it("covers all moderated write paths and leaves excluded paths alone", async () => {
      await seedClan(1, "one", "One");
      const admin = await seedAdmin(1, "Ada");
      await expect(
        moderation.assertContentAllowed(db.db, 1, "d4mn", "password")
      ).resolves.toBeUndefined();
      await expect(
        moderation.assertContentAllowed(db.db, 1, "d4mn", "api_key")
      ).resolves.toBeUndefined();
      await expect(
        moderation.assertContentAllowed(db.db, 1, "d4mn", "support_note")
      ).resolves.toBeUndefined();

      await expect(
        adminCore.updateAdminSettings(db.db, { family_name: "d4mn" }, 1)
      ).rejects.toMatchObject({ field: "family_name" });
      await expect(
        adminCore.updateAdminSettings(db.db, { family_name: ["d4mn"] } as any, 1)
      ).rejects.toMatchObject({ field: "family_name" });
      await expect(adminCore.createRole(db.db, "d4mn", {}, 1)).rejects.toMatchObject({
        field: "name",
      });
      await expect(
        adminCore.createMember(db.db, { name: "d4mn", login_enabled: false } as any, 1)
      ).rejects.toMatchObject({ field: "name" });
      await expect(
        signupClan(db.db, {
          clan_name: "Safe family",
          slug: "safe-family",
          billing_email: "safe@example.com",
          admin_name: "d4mn",
          password: "Password1!",
        })
      ).rejects.toMatchObject({ field: "admin_name" });
      await expect(
        signupClan(db.db, {
          clan_name: "Safe family",
          slug: "safe-family",
          billing_email: "safe@example.com",
          admin_name: "Admin",
          password: "D4mnPassword1!",
        })
      ).resolves.toBeTruthy();

      await expect(tasksCore.createCategory(db.db, { name: "d4mn" }, 1)).rejects.toMatchObject({
        field: "name",
      });
      await expect(
        tasksCore.updateTask(db.db, admin as any, 999, { name: "d4mn" }, 1)
      ).rejects.toMatchObject({ status: 404 });
      await expect(listsCore.createList(db.db, "d4mn", 1)).rejects.toMatchObject({ field: "name" });
      await expect(meals.setEntry(db.db, "2026-12-01", "dinner", "d4mn", 1)).rejects.toMatchObject({
        field: "text",
      });
      expect(await db.queryAll("SELECT text FROM meal_plan")).toHaveLength(0);
      await expect(
        holidays.createHoliday(db.db, { name: "d4mn", date: "2026-12-01" }, 1)
      ).rejects.toMatchObject({ field: "name" });
      await expect(
        calendarCore.createConnection(db.db, { label: "d4mn", calendar_id: "primary" }, 1)
      ).rejects.toMatchObject({ field: "label" });

      const list = await listsCore.createList(db.db, "Groceries", 1);
      await expect(listsCore.addItem(db.db, list.id, "d4mn", 1)).rejects.toMatchObject({
        field: "text",
      });
      expect((await db.queryAll("SELECT text FROM list_items"))).toHaveLength(0);
      await meals.setEntry(db.db, "2026-12-01", "lunch", "Pasta  !!", 1);
      expect((await db.queryAll("SELECT text FROM meal_plan"))[0]?.text).toBe("Pasta  !!");
      const task = await tasksCore.createTask(
        db.db,
        admin as any,
        { name: "Woo!!  Family", description: "All good" },
        1
      );
      expect(task.name).toBe("Woo!!  Family");
      const conn = await calendarCore.createConnection(
        db.db,
        { label: "Family  Calendar", calendar_id: "primary" },
        1
      );
      expect(conn.label).toBe("Family  Calendar");
      await expect(
        calendarCore.updateConnection(db.db, conn.id, { label: "d4mn" }, 1)
      ).rejects.toMatchObject({ field: "label" });
      await expect(
        tasksCore.updateTask(db.db, admin as any, task.id, { name: "d4mn" }, 1)
      ).rejects.toMatchObject({ field: "name" });
      const unchanged = await db.db
        .select()
        .from(s.tasks)
        .where(eq(s.tasks.id, task.id))
        .get();
      expect(unchanged?.name).toBe("Woo!!  Family");
    });

    it("audits policy changes with scoped old and new values", async () => {
      await seedClan(1, "one", "One");
      const term = await moderation.addClanAllowTerm(
        db.db,
        1,
        { type: "member", id: 1 },
        "family name"
      );
      await moderation.removeClanAllowTerm(db.db, 1, { type: "member", id: 1 }, term.id);
      const entries = await listClanAuditEntries(db.db, 1, {
        action: "moderation.clan.allow.create",
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]?.newValues).toMatchObject({ kind: "allow", clanId: 1 });
      const global = await moderation.addGlobalBlockTerm(db.db, { type: "operator", id: 7 }, "badword");
      const instanceEntries = await listInstanceAuditEntries(db.db, {
        action: "moderation.global.block.create",
      });
      expect(instanceEntries.some((entry) => entry.targetId === global.id)).toBe(true);
    });

    it("flags and refreshes external calendar text without changing stored values", async () => {
      await seedClan(1, "one", "One");
      const [conn] = await db.db
        .insert(s.calendarConnections)
        .values({ clanId: 1, provider: "google", calendarId: "primary" })
        .returning()
        .all();
      await db.db
        .insert(s.calendarCache)
        .values({
          clanId: 1,
          connectionId: conn.id,
          eventId: "event-1",
          summary: "D4MN dentist",
          location: "school",
          startAt: "2026-12-01T10:00:00",
        })
        .run();
      await moderation.addClanAllowTerm(db.db, 1, { type: "member", id: 1 }, "damn");
      const { refreshCalendarModerationFlags } = await import("../src/core/calendar.js");
      await refreshCalendarModerationFlags(db.db, 1);
      const rows = await db.queryAll(
        "SELECT summary, summary_flagged, location_flagged FROM calendar_cache"
      );
      expect(rows[0]?.summary).toBe("D4MN dentist");
      expect(rows[0]?.summary_flagged).toBe(0);
      expect(rows[0]?.location_flagged).toBe(0);
      await moderation.removeClanAllowTerm(
        db.db,
        1,
        { type: "member", id: 1 },
        (await moderation.listClanPolicyTerms(db.db, 1)).allow[0].id
      );
      await refreshCalendarModerationFlags(db.db, 1);
      const flagged = await db.queryAll("SELECT summary_flagged FROM calendar_cache");
      expect(flagged[0]?.summary_flagged).toBe(1);
    });

    it("does not cross clan boundaries when managing policy terms", async () => {
      await seedClan(1, "one", "One");
      await seedClan(2, "two", "Two");
      const term = await moderation.addClanBlockTerm(
        db.db,
        1,
        { type: "member", id: 1 },
        "onlyone"
      );
      await expect(
        moderation.removeClanBlockTerm(db.db, 2, { type: "member", id: 2 }, term.id)
      ).rejects.toMatchObject({ status: 400 });
      const stillThere = await db.db
        .select()
        .from(s.moderationTerms)
        .where(eq(s.moderationTerms.id, term.id))
        .all();
      expect(stillThere).toHaveLength(1);
    });
  });
}

describe("moderation HTTP routes", () => {
  let db: TestDatabase;
  let app: Hono;
  let adminCookie: string;
  let memberCookie: string;
  let foreignAdminCookie: string;
  let operatorCookie: string;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    const securityLayer = createSecurity(db.db, SECRET);
    initSecurity(securityLayer);
    moderation.configureModeration({ enabled: true });
    moderation.invalidateModerationCache();

    await db.db.insert(s.clans).values({ id: 2, slug: "two", name: "Two" }).run();
    const passwordHash = await hashPassword("password1");
    const [admin] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Ada", isAdmin: true, passwordHash, loginEnabled: true })
      .returning()
      .all();
    const [member] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Mem", passwordHash, loginEnabled: true })
      .returning()
      .all();
    const [foreignAdmin] = await db.db
      .insert(s.users)
      .values({ clanId: 2, name: "Grace", isAdmin: true, passwordHash, loginEnabled: true })
      .returning()
      .all();
    const [operator] = await db.db
      .insert(s.instanceOperators)
      .values({ username: "root", passwordHash })
      .returning()
      .all();

    const cookieFor = async (userId: number, clanId: number) =>
      `clanboard_session=${await signSession(SECRET, { userId, clanId })}`;
    adminCookie = await cookieFor(admin!.id!, 1);
    memberCookie = await cookieFor(member!.id!, 1);
    foreignAdminCookie = await cookieFor(foreignAdmin!.id!, 2);
    operatorCookie = `clanboard_operator_session=${await signOperatorSession(SECRET, {
      operatorId: operator!.id!,
    })}`;

    const operatorRoutes = new Hono();
    operatorRoutes.use("*", security().requireOperator);
    operatorRoutes.get("/moderation/terms", (c) =>
      respond(c, () => moderation.listGlobalBlockTerms(getDb(c)))
    );
    operatorRoutes.post("/moderation/terms", (c) =>
      respond(c, async () => {
        const body = (await readJson(c)) as { term: string };
        const operatorId = Number(((c as any).get("operator") as { id: number }).id);
        const term = await moderation.addGlobalBlockTerm(
          getDb(c),
          { type: "operator", id: operatorId },
          body.term
        );
        const clanIds = await calendarCore.refreshAllCalendarModerationFlags(getDb(c));
        clanIds.forEach(notifyCalendar);
        return term;
      }, { status: 201 })
    );
    operatorRoutes.delete("/moderation/terms/:id", (c) =>
      respond(c, async () => {
        const operatorId = Number(((c as any).get("operator") as { id: number }).id);
        await moderation.removeGlobalBlockTerm(
          getDb(c),
          { type: "operator", id: operatorId },
          Number(c.req.param("id"))
        );
        const clanIds = await calendarCore.refreshAllCalendarModerationFlags(getDb(c));
        clanIds.forEach(notifyCalendar);
        return null;
      }, { status: 204 })
    );

    app = new Hono();
    app.route("/api/operator", operatorRoutes);

    const moderationRoutes = new Hono();
    moderationRoutes.use("*", securityLayer.authenticated, requireWritableClan());
    moderationRoutes.post("/check", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        const user = (c as any).get("user") as { id?: number } | undefined;
        checkRateLimit({
          action: "moderation-check",
          key: `${scope.clanId}:${user?.id ?? "unknown"}`,
          limit: 60,
          windowMs: 60_000,
        });
        const body = (await readJson(c)) as { value: string; field?: string };
        return moderation.evaluateContent(
          getDb(c),
          scope.clanId,
          body.value,
          typeof body.field === "string" ? body.field : "value"
        );
      })
    );
    app.route("/api/moderation", moderationRoutes);

    const publicRoutes = new Hono();
    publicRoutes.post("/check", (c) =>
      respond(c, async () => {
        checkRateLimit({
          action: "moderation-check",
          key: `public:${c.req.header("x-forwarded-for")?.split(",")[0]?.trim() || "public"}`,
          limit: 30,
          windowMs: 60_000,
        });
        const body = (await readJson(c)) as { value: string; field?: string };
        return moderation.evaluateContent(
          getDb(c),
          0,
          body.value,
          typeof body.field === "string" ? body.field : "value"
        );
      })
    );
    app.route("/api/moderation-public", publicRoutes);

    const policyRoutes = new Hono();
    policyRoutes.use(
      "*",
      securityLayer.authenticated,
      requireWritableClan(),
      securityLayer.requireAdmin
    );
    policyRoutes.get("/policy", (c) =>
      respond(c, () => moderation.listClanPolicyTerms(getDb(c), getScope(c).clanId))
    );
    policyRoutes.post("/policy/allow", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        const body = (await readJson(c)) as { term: string };
        const term = await moderation.addClanAllowTerm(
          getDb(c),
          scope.clanId,
          { type: "member", id: Number(((c as any).get("user") as { id: number }).id) },
          body.term
        );
        await calendarCore.refreshCalendarModerationFlags(getDb(c), scope.clanId);
        notifyCalendar(scope.clanId);
        return term;
      }, { status: 201 })
    );
    policyRoutes.delete("/policy/allow/:id", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        await moderation.removeClanAllowTerm(
          getDb(c),
          scope.clanId,
          { type: "member", id: Number(((c as any).get("user") as { id: number }).id) },
          Number(c.req.param("id"))
        );
        await calendarCore.refreshCalendarModerationFlags(getDb(c), scope.clanId);
        notifyCalendar(scope.clanId);
        return null;
      }, { status: 204 })
    );
    policyRoutes.post("/policy/block", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        const body = (await readJson(c)) as { term: string };
        const term = await moderation.addClanBlockTerm(
          getDb(c),
          scope.clanId,
          { type: "member", id: Number(((c as any).get("user") as { id: number }).id) },
          body.term
        );
        await calendarCore.refreshCalendarModerationFlags(getDb(c), scope.clanId);
        notifyCalendar(scope.clanId);
        return term;
      }, { status: 201 })
    );
    policyRoutes.delete("/policy/block/:id", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        await moderation.removeClanBlockTerm(
          getDb(c),
          scope.clanId,
          { type: "member", id: Number(((c as any).get("user") as { id: number }).id) },
          Number(c.req.param("id"))
        );
        await calendarCore.refreshCalendarModerationFlags(getDb(c), scope.clanId);
        notifyCalendar(scope.clanId);
        return null;
      }, { status: 204 })
    );
    app.route("/api/moderation-policy", policyRoutes);
  });

  afterAll(async () => {
    await db.close();
  });

  beforeEach(() => {
    resetRateLimits();
    moderation.configureModeration({ enabled: true });
    moderation.invalidateModerationCache();
  });

  function call(path: string, options: RequestInit = {}, cookie?: string) {
    const headers = new Headers(options.headers);
    if (cookie) headers.set("cookie", cookie);
    return app.request(path, { ...options, headers });
  }

  it("returns advisory allowed, blocked, and descriptor results", async () => {
    const allowed = await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "friendly family" }),
      },
      memberCookie
    );
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ allowed: true });

    const blocked = await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "D4MN" }),
      },
      memberCookie
    );
    expect(blocked.status).toBe(200);
    expect(await blocked.json()).toMatchObject({
      allowed: false,
      field: "name",
      code: moderation.MODERATION_BLOCKED_CODE,
    });
  });

  it("allows unauthenticated signup pre-checks without changing policy", async () => {
    const allowed = await call("/api/moderation-public/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ field: "clan_name", value: "friendly family" }),
    });
    expect(allowed.status).toBe(200);
    expect(await allowed.json()).toEqual({ allowed: true });

    const blocked = await call("/api/moderation-public/check", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ field: "admin_name", value: "D4MN" }),
    });
    expect(blocked.status).toBe(200);
    expect(await blocked.json()).toMatchObject({
      allowed: false,
      field: "admin_name",
      code: moderation.MODERATION_BLOCKED_CODE,
    });
  });

  it("rate-limits the check endpoint", async () => {
    for (let i = 0; i < 60; i += 1) {
      const res = await call(
        "/api/moderation/check",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ field: "name", value: "friendly" }),
        },
        memberCookie
      );
      expect(res.status).toBe(200);
    }
    const limited = await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "friendly" }),
      },
      memberCookie
    );
    expect(limited.status).toBe(429);
  });

  it("requires admin scope for clan policy routes", async () => {
    const member = await call("/api/moderation-policy/policy", {}, memberCookie);
    expect(member.status).toBe(403);
    const admin = await call("/api/moderation-policy/policy", {}, adminCookie);
    expect(admin.status).toBe(200);
    expect(await admin.json()).toEqual({ allow: [], block: [] });
  });

  it("treats foreign policy ids as not found", async () => {
    const created = await call(
      "/api/moderation-policy/policy/block",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ term: "onlyone" }),
      },
      adminCookie
    );
    expect(created.status).toBe(201);
    const term = (await created.json()) as { id: number };
    const foreign = await call(
      `/api/moderation-policy/policy/block/${term.id}`,
      { method: "DELETE" },
      foreignAdminCookie
    );
    expect(foreign.status).toBe(400);
    expect(((await foreign.json()) as { error: string }).error).toBe("Term not found");
  });

  it("resolves precedence through the API without leaking across clans", async () => {
    const global = await call(
      "/api/operator/moderation/terms",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ term: "banana" }),
      },
      operatorCookie
    );
    expect(global.status).toBe(201);

    const allowed = await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "banana" }),
      },
      memberCookie
    );
    expect(((await allowed.json()) as { allowed: boolean }).allowed).toBe(false);

    const clanAllow = await call(
      "/api/moderation-policy/policy/allow",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ term: "banana" }),
      },
      adminCookie
    );
    expect(clanAllow.status).toBe(201);

    const clanOne = await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "banana" }),
      },
      memberCookie
    );
    expect(((await clanOne.json()) as { allowed: boolean }).allowed).toBe(true);

    const clanTwo = await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "banana" }),
      },
      foreignAdminCookie
    );
    expect(((await clanTwo.json()) as { allowed: boolean }).allowed).toBe(false);
  });

  it("restricts operator term routes to operators", async () => {
    const admin = await call("/api/operator/moderation/terms", {}, adminCookie);
    const member = await call("/api/operator/moderation/terms", {}, memberCookie);
    expect(admin.status).toBe(403);
    expect(member.status).toBe(403);
    const operator = await call("/api/operator/moderation/terms", {}, operatorCookie);
    expect(operator.status).toBe(200);
    expect(Array.isArray(await operator.json())).toBe(true);
  });

  it("does not let check mutate policy", async () => {
    const before = await db.queryAll("SELECT COUNT(*) AS c FROM moderation_terms");
    await call(
      "/api/moderation/check",
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ field: "name", value: "d4mn" }),
      },
      memberCookie
    );
    const after = await db.queryAll("SELECT COUNT(*) AS c FROM moderation_terms");
    expect(after[0]?.c).toBe(before[0]?.c);
  });
});
