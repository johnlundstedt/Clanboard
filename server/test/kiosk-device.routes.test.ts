import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Hono } from "hono";
import { hashPassword } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import { createSecurity, getScope, readJson, respond } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession, verifySession } from "../src/web/session.js";
import { checkRateLimit, resetRateLimits } from "../src/core/abuse.js";
import * as kiosk from "../src/core/kiosk-devices.js";
import { listClanAuditEntries } from "../src/core/audit.js";
import * as s from "../src/schema.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-kiosk-device-routes-secret";

describe("admin wall-display route handlers", () => {
  let db: TestDatabase;
  let app: Hono;
  let adminCookie: string;
  let memberCookie: string;
  let foreignAdminCookie: string;

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    const securityLayer = createSecurity(db.db, SECRET);
    initSecurity(securityLayer);

    await db.db.insert(s.clans).values({ id: 2, name: "Beta" }).run();
    const passwordHash = await hashPassword("secret");
    const [admin] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Ada", isAdmin: true, passwordHash, loginEnabled: true })
      .returning()
      .all();
    const [member] = await db.db
      .insert(s.users)
      .values({ clanId: 1, name: "Member", passwordHash, loginEnabled: true })
      .returning()
      .all();
    const [foreignAdmin] = await db.db
      .insert(s.users)
      .values({ clanId: 2, name: "Grace", isAdmin: true, passwordHash, loginEnabled: true })
      .returning()
      .all();

    const cookieFor = async (userId: number, clanId: number) =>
      `clanboard_session=${await signSession(SECRET, { userId, clanId })}`;
    adminCookie = await cookieFor(admin!.id!, 1);
    memberCookie = await cookieFor(member!.id!, 1);
    foreignAdminCookie = await cookieFor(foreignAdmin!.id!, 2);

    const routes = new Hono();
    routes.get("/devices", (c) =>
      respond(c, async () => kiosk.listKioskDevices(db.db, getScope(c).clanId))
    );
    routes.post("/devices", (c) =>
      respond(
        c,
        async () => {
          const scope = getScope(c);
          const body = (await readJson(c)) as { label?: unknown };
          return kiosk.createKioskDevice(db.db, body, scope.clanId, scope.user.id ?? 0);
        },
        { status: 201 }
      )
    );
    routes.patch("/devices/:id", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        const body = (await readJson(c)) as { label?: unknown };
        return kiosk.renameKioskDevice(
          db.db,
          Number(c.req.param("id")),
          body.label,
          scope.clanId,
          scope.user.id ?? 0
        );
      })
    );
    routes.post("/devices/:id/revoke", (c) =>
      respond(c, async () => {
        const scope = getScope(c);
        return kiosk.revokeKioskDevice(
          db.db,
          Number(c.req.param("id")),
          scope.clanId,
          scope.user.id ?? 0
        );
      })
    );
    routes.get("/audit", (c) =>
      respond(c, async () =>
        listClanAuditEntries(db.db, getScope(c).clanId, { action: c.req.query("action") })
      )
    );

    app = new Hono();
    app.post("/api/kiosk/pair", (c) =>
      respond(c, async () => {
        checkRateLimit({ action: "kiosk-pair", key: clientIpForTest(c) });
        const body = await readJson(c);
        const paired = await kiosk.consumePairingCredential(db.db, body.token);
        if (!paired) {
          throw Object.assign(new Error("Invalid or expired pairing credential"), { status: 400 });
        }
        await securityLayer.setKioskSession(
          c,
          paired.userId,
          paired.clanId,
          paired.deviceId
        );
        return { ok: true };
      })
    );
    app.get("/api/kiosk/check", securityLayer.authenticated, (c) => {
      const store = c as unknown as { get(key: string): number | undefined };
      return c.json({ ok: true, kioskDeviceId: store.get("kioskDeviceId") ?? null });
    });

    const guarded = new Hono();
    guarded.use("*", securityLayer.authenticated, securityLayer.requireAdmin);
    guarded.route("/", routes);
    app.route("/api/admin", guarded);
  });

  beforeEach(() => {
    resetRateLimits();
  });

  function clientIpForTest(c: { req: { header(name: string): string | undefined } }) {
    return c.req.header("x-forwarded-for") || "test-ip";
  }

  afterAll(async () => {
    await db.close();
  });

  it("requires an admin session", async () => {
    const res = await app.request("/api/admin/devices", {
      method: "POST",
      headers: { cookie: memberCookie, "content-type": "application/json" },
      body: JSON.stringify({ label: "Kitchen" }),
    });
    expect(res.status).toBe(403);
  });

  it("creates, lists, and audits devices for the session clan only", async () => {
    const created = await app.request("/api/admin/devices", {
      method: "POST",
      headers: { cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ label: "Kitchen" }),
    });
    expect(created.status).toBe(201);
    const body = (await created.json()) as {
      device: { id: number; label: string };
      credential: { pairingUrl: string };
    };
    expect(body.device.label).toBe("Kitchen");
    expect(body.credential.pairingUrl).toContain("/app/kiosk/pair?token=");

    const listed = await app.request("/api/admin/devices", { headers: { cookie: adminCookie } });
    expect(listed.status).toBe(200);
    const devices = (await listed.json()) as { id: number }[];
    expect(devices.map((d) => d.id)).toContain(body.device.id);

    const audited = await app.request("/api/admin/audit?action=clan.kiosk_device.create", {
      headers: { cookie: adminCookie },
    });
    const entries = (await audited.json()) as { targetId: number; actorType: string }[];
    expect(entries.some((e) => e.targetId === body.device.id && e.actorType === "member")).toBe(true);
  });

  it("treats a foreign clan's device id as not found", async () => {
    const created = await app.request("/api/admin/devices", {
      method: "POST",
      headers: { cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ label: "Porch" }),
    });
    const body = (await created.json()) as { device: { id: number } };

    const renamed = await app.request(`/api/admin/devices/${body.device.id}`, {
      method: "PATCH",
      headers: { cookie: foreignAdminCookie, "content-type": "application/json" },
      body: JSON.stringify({ label: "Stolen" }),
    });
    expect(renamed.status).toBe(404);

    const revoked = await app.request(`/api/admin/devices/${body.device.id}/revoke`, {
      method: "POST",
      headers: { cookie: foreignAdminCookie },
    });
    expect(revoked.status).toBe(404);
  });

  it("issues a device-bound session and rejects it after revocation", async () => {
    const created = await app.request("/api/admin/devices", {
      method: "POST",
      headers: { cookie: adminCookie, "content-type": "application/json" },
      body: JSON.stringify({ label: "Lounge" }),
    });
    const createdBody = (await created.json()) as {
      device: { id: number };
      credential: { token: string };
    };
    const device = createdBody.device;
    const credential = createdBody.credential;

    const paired = await app.request("/api/kiosk/pair", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ token: credential.token }),
    });
    expect(paired.status).toBe(200);
    const setCookie = paired.headers.get("set-cookie") || "";
    const token = /clanboard_session=([^;]+)/.exec(setCookie)?.[1] || "";
    const session = await verifySession(SECRET, token);
    expect(session).toMatchObject({ clanId: 1, kioskDeviceId: device.id });

    const kioskCookie = `clanboard_session=${token}`;
    const checked = await app.request("/api/kiosk/check", { headers: { cookie: kioskCookie } });
    expect(checked.status).toBe(200);
    expect((await checked.json()) as { kioskDeviceId: number }).toMatchObject({
      kioskDeviceId: device.id,
    });

    await app.request(`/api/admin/devices/${device.id}/revoke`, {
      method: "POST",
      headers: { cookie: adminCookie },
    });
    const afterRevoke = await app.request("/api/kiosk/check", { headers: { cookie: kioskCookie } });
    expect(afterRevoke.status).toBe(401);
    expect((await afterRevoke.json()) as { kiosk_unpaired: boolean }).toMatchObject({
      kiosk_unpaired: true,
    });
  });

  it("rate-limits repeated pairing attempts", async () => {
    let status = 200;
    let firstStatus = 200;
    for (let i = 0; i < 25; i += 1) {
      const res = await app.request("/api/kiosk/pair", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ token: "zzzzzzzzzzzzzzzzzz" }),
      });
      if (i === 0) firstStatus = res.status;
      status = res.status;
      if (status === 429) break;
    }
    expect(firstStatus).toBe(400);
    expect(status).toBe(429);
  });
});
