import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { initContainerDb } from "../src/core/container-db.js";
import { setSetting } from "../src/core/db.js";
import { initEmailConfig } from "../src/core/email.js";
import { resetRateLimits } from "../src/core/abuse.js";
import authModule from "../src/modules/auth/index.js";
import { completeOnboarding } from "../src/core/onboarding.js";
import {
  createSecurity,
  getDb,
  getScope,
  requireWritableClan,
  respond,
} from "../src/web/helpers.js";
import { initSecurity, security } from "../src/web/security.js";
import { verifySession } from "../src/web/session.js";
import { makeSqliteDatabase, type TestDatabase } from "./helpers/db.js";

const SECRET = "test-session-secret";

describe("fresh install onboarding smoke", () => {
  let db: TestDatabase;
  let app: Hono;
  let sent: Array<{ to: string; subject: string; text: string }>;

  function temporaryPassword(text: string): string {
    return /Your temporary password is:\s*\n\s*\n\s+(\S+)/.exec(text)?.[1] ?? "";
  }

  function cookieFrom(res: Response): string {
    return decodeURIComponent(res.headers.get("set-cookie")?.match(/clanboard_session=([^;]+)/)?.[1] ?? "");
  }

  function request(path: string, options: { method?: string; body?: unknown; cookie?: string } = {}) {
    return app.request(path, {
      method: options.method ?? "GET",
      headers: {
        "content-type": "application/json",
        "cf-connecting-ip": "203.0.113.21",
        ...(options.cookie ? { cookie: `clanboard_session=${options.cookie}` } : {}),
      },
      ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
  }

  beforeAll(async () => {
    db = await makeSqliteDatabase();
    initContainerDb(db.db);
    initSecurity(createSecurity(db.db, SECRET));
    app = new Hono();
    app.route("/api/auth", authModule.app);
    app.post(
      "/api/onboarding/complete",
      security().authenticated,
      requireWritableClan(),
      (c) =>
        respond(c, async () => {
          const scope = getScope(c);
          return completeOnboarding(
            getDb(c),
            await c.req.json(),
            scope.clanId,
            scope.user.id
          );
        })
    );
  });

  beforeEach(async () => {
    await db.reset();
    resetRateLimits();
    sent = [];
    initEmailConfig({ resendApiKey: null });
    await setSetting(db.db, "resend_api_key", "re_test", 1);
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

  it("signup, mailed password, first login, password change, wizard, pairing, and app load", async () => {
    const signup = await request("/api/auth/signup", {
      method: "POST",
      body: {
        clan_name: "Smoke Clan",
        billing_email: "owner@smoke.test",
        admin_name: "Smoke Owner",
      },
    });
    expect(signup.status).toBe(200);
    expect(signup.headers.get("set-cookie")).toBeNull();
    const signupBody = (await signup.json()) as Record<string, unknown>;
    expect(JSON.stringify(signupBody)).not.toContain("temporaryPassword");
    expect(sent.map((message) => message.subject)).toEqual([
      "Welcome to Clanboard!",
      "Your Clanboard temporary password",
    ]);
    const temporary = temporaryPassword(sent[1].text);
    expect(temporary).toBeTruthy();

    const login = await request("/api/auth/login", {
      method: "POST",
      body: { email: "owner@smoke.test", password: temporary },
    });
    expect(login.status).toBe(200);
    const cookie = cookieFrom(login);
    expect((await verifySession(SECRET, cookie))?.userId).toBeTruthy();

    const pendingMe = await request("/api/auth/me", { cookie });
    expect(pendingMe.status).toBe(200);
    await expect(pendingMe.json()).resolves.toMatchObject({
      must_change_password: true,
      onboarding_required: true,
    });

    const changed = await request("/api/auth/set-password", {
      method: "POST",
      cookie,
      body: { current_password: temporary, new_password: "Newpass1!" },
    });
    expect(changed.status).toBe(200);

    const afterPassword = await request("/api/auth/me", { cookie });
    await expect(afterPassword.json()).resolves.toMatchObject({
      must_change_password: false,
      onboarding_required: true,
    });

    const onboarding = await request("/api/onboarding/complete", {
      method: "POST",
      cookie,
      body: {
        members: [
          {
            name: "Smoke Parent",
            role: "Parent",
            birthday: "1990-01-02",
            login_enabled: true,
            email: "parent@smoke.test",
          },
          { name: "Smoke Kid", role: "Younger Kids", login_enabled: false },
        ],
        wall_display: { label: "Smoke Wall" },
      },
    });
    expect(onboarding.status).toBe(200);
    const onboardingBody = (await onboarding.json()) as {
      members_created: number;
      email_failures: unknown[];
      wall_display: { credential: { token: string; pairingUrl: string; code: string } };
    };
    expect(onboardingBody.members_created).toBe(2);
    expect(onboardingBody.email_failures).toEqual([]);
    expect(onboardingBody.wall_display.credential.token).toBeTruthy();

    const paired = await request("/api/auth/kiosk/pair", {
      method: "POST",
      body: { token: onboardingBody.wall_display.credential.token },
    });
    expect(paired.status).toBe(200);

    const finalMe = await request("/api/auth/me", { cookie });
    expect(finalMe.status).toBe(200);
    const me = (await finalMe.json()) as {
      onboarding_required: boolean;
      enabled_modules: string[];
      clan_status: { operational_status: string };
    };
    expect(me.onboarding_required).toBe(false);
    expect(me.enabled_modules.length).toBeGreaterThan(0);
    expect(me.clan_status.operational_status).toBe("active");
    expect(sent).toHaveLength(4);
  });
});
