import { eq } from "drizzle-orm";
import { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  assertBillingAdmin,
  createCheckoutSession,
} from "../src/core/billing.js";
import { getClanAccess, listWritableClanIds } from "../src/core/clan-status.js";
import { initConfig } from "../src/core/config.js";
import { initContainerDb } from "../src/core/container-db.js";
import { changeLog } from "../src/core/changes.js";
import {
  consumePairingCredential,
  assertKioskDeviceSession,
  createKioskDevice,
  revokeKioskDevice,
} from "../src/core/kiosk-devices.js";
import { listLists, createList, addItem, autoDeleteCheckedItems } from "../src/core/lists.js";
import { createRole } from "../src/core/admin.js";
import { issueVerification, signupClan, verifyEmail } from "../src/core/signup.js";
import { bindWsBroadcast, notify } from "../src/web/events.js";
import {
  createSecurity,
  getScope,
  requireWritableClan,
  respond,
} from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { sessionCookieName, signSession } from "../src/web/session.js";
import { clans } from "../src/schema.js";
import {
  closeD1,
  makeD1Database,
  makeSqliteDatabase,
  type TestDatabase,
} from "./helpers/db.js";

const SECRET = "two-clan-integration-secret";

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

afterAll(async () => {
  await closeD1();
});

function fakeStripeFetch(calls: Array<{ url: string; init: RequestInit }>) {
  return (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    return new Response(
      JSON.stringify({ id: "cs_test_two_clan", url: "https://checkout.example.test/session" }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }) as typeof fetch;
}

for (const backend of backends) {
  describe(`two-clan integration (${backend.name})`, () => {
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
        db = await makeD1Database();
      } else {
        await db.reset();
      }
      initContainerDb(db.db);
      initConfig({
        STRIPE_SECRET_KEY: "sk_test_two_clan",
        STRIPE_PRICE_MONTHLY: "price_monthly_two_clan",
        STRIPE_PRICE_YEARLY: "price_yearly_two_clan",
      });
      initSecurity(createSecurity(db.db, SECRET));
    });

    async function seedClans() {
      const alpha = await signupClan(db.db, {
        clan_name: "Alpha",
        billing_email: "alpha@example.test",
        admin_name: "Alex",
        password: "S3cret!pass",
      });
      const beta = await signupClan(db.db, {
        clan_name: "Beta",
        billing_email: "beta@example.test",
        admin_name: "Alex",
        password: "S3cret!pass",
      });

      const alphaVerification = await issueVerification(db.db, alpha.billing.email);
      const betaVerification = await issueVerification(db.db, beta.billing.email);
      await verifyEmail(db.db, alphaVerification.token);
      await verifyEmail(db.db, betaVerification.token);

      const alphaToken = await signSession(SECRET, {
        userId: alpha.admin.id,
        clanId: alpha.clan.id,
      });
      const betaToken = await signSession(SECRET, {
        userId: beta.admin.id,
        clanId: beta.clan.id,
      });

      return {
        alpha,
        beta,
        alphaCookie: `${sessionCookieName}=${alphaToken}`,
        betaCookie: `${sessionCookieName}=${betaToken}`,
      };
    }

    it("keeps signup, roles, writes, jobs, realtime, billing, and kiosk state tenant-scoped", async () => {
      const { alpha, beta, alphaCookie, betaCookie } = await seedClans();

      expect(alpha.admin.name).toBe("Alex");
      expect(beta.admin.name).toBe("Alex");
      expect((await getClanAccess(db.db, alpha.clan.id)).verified).toBe(true);
      expect((await getClanAccess(db.db, beta.clan.id)).verified).toBe(true);

      const alphaRole = await createRole(db.db, "Helper", {}, alpha.clan.id);
      const betaRole = await createRole(db.db, "Helper", {}, beta.clan.id);
      expect(alphaRole.id).not.toBe(betaRole.id);

      const alphaList = await createList(db.db, "Shared list", alpha.clan.id);
      const betaList = await createList(db.db, "Shared list", beta.clan.id);
      await addItem(db.db, alphaList.id, "Alpha item", alpha.clan.id);
      await addItem(db.db, betaList.id, "Beta item", beta.clan.id);

      const alphaLists = await listLists(db.db, alpha.clan.id);
      const betaLists = await listLists(db.db, beta.clan.id);
      expect(alphaLists.some((list) => list.items?.some((item) => item.text === "Alpha item"))).toBe(
        true
      );
      expect(alphaLists.some((list) => list.items?.some((item) => item.text === "Beta item"))).toBe(
        false
      );
      expect(betaLists.some((list) => list.items?.some((item) => item.text === "Beta item"))).toBe(
        true
      );
      expect(betaLists.some((list) => list.items?.some((item) => item.text === "Alpha item"))).toBe(
        false
      );
      expect(await autoDeleteCheckedItems(db.db, alpha.clan.id)).toBe(0);
      expect(await autoDeleteCheckedItems(db.db, beta.clan.id)).toBe(0);

      changeLog.begin();
      const alphaRev = changeLog.currentRev(alpha.clan.id);
      const betaRev = changeLog.currentRev(beta.clan.id);
      changeLog.record("lists", alpha.clan.id);
      expect(changeLog.currentRev(alpha.clan.id)).toBe(alphaRev + 1);
      expect(changeLog.currentRev(beta.clan.id)).toBe(betaRev);

      const broadcasts: Array<{ table: string; payload: Record<string, unknown> }> = [];
      bindWsBroadcast((table, payload = {}) => {
        broadcasts.push({ table, payload });
      });
      notify("lists", {}, alpha.clan.id);
      expect(broadcasts.at(-1)?.payload.clanId).toBe(alpha.clan.id);

      await assertBillingAdmin(db.db, alpha.clan.id, alpha.admin.id);
      const stripeCalls: Array<{ url: string; init: RequestInit }> = [];
      const checkout = await createCheckoutSession(db.db, alpha.clan.id, {
        plan: "monthly",
        successUrl: "https://app.example.test/billing/success",
        cancelUrl: "https://app.example.test/billing",
        fetchImpl: fakeStripeFetch(stripeCalls),
      });
      expect(checkout.id).toBe("cs_test_two_clan");
      const checkoutBody = stripeCalls[0]?.init.body as URLSearchParams;
      expect(checkoutBody.get("success_url")).toBe("https://app.example.test/billing/success");
      expect(checkoutBody.get("cancel_url")).toBe("https://app.example.test/billing");
      expect(checkoutBody.toString()).not.toContain("/c/");

      const created = await createKioskDevice(
        db.db,
        { label: "Alpha wall" },
        alpha.clan.id,
        alpha.admin.id
      );
      const paired = await consumePairingCredential(db.db, created.credential.token);
      expect(paired?.clanId).toBe(alpha.clan.id);
      expect(await assertKioskDeviceSession(db.db, paired!.deviceId, alpha.clan.id)).toBe(true);
      expect(await assertKioskDeviceSession(db.db, paired!.deviceId, beta.clan.id)).toBe(false);
      await revokeKioskDevice(db.db, created.device.id, alpha.clan.id, alpha.admin.id);
      expect(await assertKioskDeviceSession(db.db, paired!.deviceId, alpha.clan.id)).toBe(false);

      const app = new Hono();
      app.use("*", createSecurity(db.db, SECRET).authenticated, requireWritableClan());
      app.post("/write", (c) =>
        respond(c, async () => ({ clanId: getScope(c).clanId }))
      );
      app.post("/write/:clanId", (c) =>
        respond(c, async () => {
          const scope = getScope(c);
          if (scope.clanId !== Number(c.req.param("clanId"))) {
            throw Object.assign(new Error("Wrong clan"), { status: 403 });
          }
          return { clanId: scope.clanId };
        })
      );

      const alphaRes = await app.request("/write", {
        method: "POST",
        headers: { cookie: alphaCookie },
      });
      const betaRes = await app.request("/write", {
        method: "POST",
        headers: { cookie: betaCookie },
      });
      expect(alphaRes.status).toBe(200);
      expect(await alphaRes.json()).toMatchObject({ clanId: alpha.clan.id });
      expect(betaRes.status).toBe(200);
      expect(await betaRes.json()).toMatchObject({ clanId: beta.clan.id });
      const crossClanRes = await app.request(`/write/${beta.clan.id}`, {
        method: "POST",
        headers: { cookie: alphaCookie },
      });
      expect(crossClanRes.status).toBe(403);

      await db.db
        .update(clans)
        .set({ operationalStatus: "suspended" })
        .where(eq(clans.id, beta.clan.id))
        .run();
      expect((await getClanAccess(db.db, beta.clan.id)).readOnlyReason).toBe("operational_status");
      expect((await getClanAccess(db.db, alpha.clan.id)).readOnly).toBe(false);
      const writableClans = await listWritableClanIds(db.db);
      expect(writableClans).toContain(alpha.clan.id);
      expect(writableClans).not.toContain(beta.clan.id);

      const suspendedRes = await app.request("/write", {
        method: "POST",
        headers: { cookie: betaCookie },
      });
      expect(suspendedRes.status).toBe(403);

      await db.db
        .update(clans)
        .set({ operationalStatus: "active" })
        .where(eq(clans.id, beta.clan.id))
        .run();
      const reactivatedRes = await app.request("/write", {
        method: "POST",
        headers: { cookie: betaCookie },
      });
      expect(reactivatedRes.status).toBe(200);
    });
  });
}
