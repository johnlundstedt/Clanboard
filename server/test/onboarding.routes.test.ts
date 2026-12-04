import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { seedDefaultRoles } from "../src/core/admin.js";
import { initContainerDb } from "../src/core/container-db.js";
import { setSetting } from "../src/core/db.js";
import { initEmailConfig } from "../src/core/email.js";
import { billingIdentities, clans, users } from "../src/schema.js";
import {
  createSecurity,
  getDb,
  getScope,
  requireWritableClan,
  respond,
} from "../src/web/helpers.js";
import { initSecurity, security } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import { completeOnboarding } from "../src/core/onboarding.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-session-secret";

describe("onboarding complete route", () => {
  let db: TestDatabase;
  let app: Hono;
  let ownerId: number;
  let otherAdminId: number;
  let sent: Array<{ to: string; subject: string; text: string }>;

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
    const [otherAdmin] = await db.db.insert(users).values({
      clanId: 1,
      name: "Other Admin",
      passwordHash: "admin-hash",
      isAdmin: true,
      loginEnabled: true,
    }).returning().all();
    ownerId = owner.id;
    otherAdminId = otherAdmin.id;
    await seedDefaultRoles(db.db, 1);
    await setSetting(db.db, "resend_api_key", "re_test", 1);
  }

  function completeRequest(userId: number, body: Record<string, unknown> = {}) {
    return signSession(SECRET, { userId, clanId: 1 }).then((token) =>
      app.request("/api/onboarding/complete", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          cookie: `clanboard_session=${token}`,
        },
        body: JSON.stringify(body),
      })
    );
  }

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));
    app = new Hono();
    app.post(
      "/api/onboarding/complete",
      security().authenticated,
      requireWritableClan(),
      (c) =>
        respond(c, async () => {
          const scope = getScope(c);
          const result = await completeOnboarding(
            getDb(c),
            await c.req.json(),
            scope.clanId,
            scope.user.id
          );
          return result;
        })
    );
  });

  beforeEach(async () => {
    await db.reset();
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

  afterAll(async () => {
    await db.close();
  });

  const members = [
    { name: "Parent Two", role: "Parent", login_enabled: true, email: "parent@example.test" },
    { name: "Kid", role: "Younger Kids", login_enabled: false },
  ];

  it("lets the owner complete onboarding once", async () => {
    const res = await completeRequest(ownerId, { members, wall_display: null });
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toMatchObject({ ok: true, members_created: 2 });
    expect(sent).toHaveLength(2);

    const second = await completeRequest(ownerId, { members: [] });
    expect(second.status).toBe(400);
    await expect(second.json()).resolves.toMatchObject({ error: "Onboarding is already complete" });
  });

  it("rejects a non-owner admin", async () => {
    const res = await completeRequest(otherAdminId, { members });
    expect(res.status).toBe(403);
    await expect(res.json()).resolves.toMatchObject({
      error: "Only the clan owner can complete onboarding",
    });
    const rows = await db.db.select().from(users).all();
    expect(rows).toHaveLength(2);
  });

  it("returns per-row validation errors and creates nothing", async () => {
    const res = await completeRequest(ownerId, {
      members: [
        { name: "Bad Role", role: "Kiosk" },
        { name: "Dup", role: "Parent", login_enabled: true, email: "dup@example.test" },
        { name: "Dup", role: "Parent", login_enabled: true, email: "dup@example.test" },
      ],
    });
    expect(res.status).toBe(400);
    const body = (await res.json()) as { errors: Array<{ row: number; field: string }> };
    expect(body.errors).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ row: 0, field: "role" }),
        expect.objectContaining({ row: 2, field: "email" }),
      ])
    );
    const rows = await db.db.select().from(users).all();
    expect(rows).toHaveLength(2);
  });

  it("blocks restricted clans before onboarding writes", async () => {
    await db.db
      .update(clans)
      .set({ operationalStatus: "suspended" })
      .where(eq(clans.id, 1))
      .run();
    const res = await completeRequest(ownerId, { members, wall_display: { label: "Kitchen" } });
    expect(res.status).toBe(403);
    const rows = await db.db.select().from(users).all();
    expect(rows).toHaveLength(2);
    expect(sent).toEqual([]);
  });
});
