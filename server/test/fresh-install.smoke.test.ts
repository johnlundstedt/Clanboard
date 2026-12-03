import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { initContainerDb } from "../src/core/container-db.js";
import { setSetting } from "../src/core/db.js";
import { initEmailConfig } from "../src/core/email.js";
import { initConfig } from "../src/core/config.js";
import { resetRateLimits } from "../src/core/abuse.js";
import authModule from "../src/modules/auth/index.js";
import {
  verifySocialCookie,
  type SocialAuthState,
} from "../src/web/social-cookies.js";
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
const SOCIAL_ISSUER = "https://smoke-social.test/issuer";
const SOCIAL_TOKEN_URL = "https://smoke-social.test/token";
const SOCIAL_JWKS_URL = "https://smoke-social.test/jwks";
const SOCIAL_CALLBACK = "https://app.test/api/auth/social/google/callback";

let socialPrivateKey: any;
let socialPublicJwk: Record<string, unknown>;

function encodeBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

async function signSocialToken(nonce: string, email: string, subject: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(
    JSON.stringify({ alg: "RS256", kid: "smoke-key", typ: "JWT" })
  );
  const payload = encodeBase64Url(
    JSON.stringify({
      iss: SOCIAL_ISSUER,
      aud: "smoke-google-client",
      sub: subject,
      exp: now + 600,
      nonce,
      email,
      email_verified: true,
      name: "Social Owner",
    })
  );
  const data = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    socialPrivateKey,
    new TextEncoder().encode(data)
  );
  return `${data}.${encodeBase64Url(new Uint8Array(signature))}`;
}

function stubSocialProvider(idToken: string, codeVerifier: string): void {
  vi.stubGlobal(
    "fetch",
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === SOCIAL_TOKEN_URL) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        expect(body.get("code_verifier")).toBe(codeVerifier);
        return new Response(JSON.stringify({ id_token: idToken }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === SOCIAL_JWKS_URL) {
        return new Response(JSON.stringify({ keys: [socialPublicJwk] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }
  );
}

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

  function stubEmailDelivery(): void {
    sent = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: { body?: string }) => {
        sent.push(JSON.parse(init?.body ?? "{}") as { to: string; subject: string; text: string });
        return { ok: true } as Response;
      })
    );
  }

  async function startSocialFlow() {
    const response = await app.request("/api/auth/social/google/start", {
      headers: { "cf-connecting-ip": "203.0.113.21" },
    });
    const token = decodeURIComponent(
      response.headers.get("set-cookie")?.match(/clanboard_social_state=([^;]+)/)?.[1] ?? ""
    );
    const state = await verifySocialCookie<SocialAuthState>(SECRET, token, "login");
    expect(state).not.toBeNull();
    return { token, state: state as SocialAuthState };
  }

  beforeAll(async () => {
    const pair = await crypto.subtle.generateKey(
      {
        name: "RSASSA-PKCS1-v1_5",
        modulusLength: 2048,
        publicExponent: new Uint8Array([1, 0, 1]),
        hash: "SHA-256",
      },
      true,
      ["sign", "verify"]
    );
    socialPrivateKey = pair.privateKey;
    socialPublicJwk = {
      ...(await crypto.subtle.exportKey("jwk", pair.publicKey)),
      kid: "smoke-key",
      use: "sig",
      alg: "RS256",
    };
    initConfig({
      SESSION_SECRET: SECRET,
      SOCIAL_GOOGLE_CLIENT_ID: "smoke-google-client",
      SOCIAL_GOOGLE_CLIENT_SECRET: "smoke-google-secret",
      SOCIAL_GOOGLE_CALLBACK_URL: SOCIAL_CALLBACK,
      SOCIAL_GOOGLE_ISSUER: SOCIAL_ISSUER,
      SOCIAL_GOOGLE_AUTHORIZATION_URL: `${SOCIAL_ISSUER}/authorize`,
      SOCIAL_GOOGLE_TOKEN_URL: SOCIAL_TOKEN_URL,
      SOCIAL_GOOGLE_JWKS_URL: SOCIAL_JWKS_URL,
    });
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
    stubEmailDelivery();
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

  it("social signup, onboarding, and social login", async () => {
    const { token, state } = await startSocialFlow();
    const idToken = await signSocialToken(
      state.nonce,
      "social-owner@smoke.test",
      "smoke-social-owner"
    );
    stubSocialProvider(idToken, state.codeVerifier);
    const callback = await app.request(
      `/api/auth/social/google/callback?code=smoke-code&state=${encodeURIComponent(state.state)}`,
      {
        headers: {
          cookie: `clanboard_social_state=${token}`,
          "cf-connecting-ip": "203.0.113.21",
        },
      }
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/app/social-signup");
    const pendingToken = decodeURIComponent(
      callback.headers.get("set-cookie")?.match(/clanboard_social_state=([^;]+)/)?.[1] ?? ""
    );
    expect(pendingToken).toBeTruthy();

    const signup = await app.request("/api/auth/social/signup", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `clanboard_social_state=${pendingToken}`,
        "cf-connecting-ip": "203.0.113.21",
      },
      body: JSON.stringify({ clan_name: "Social Smoke Clan", admin_name: "Social Owner" }),
    });
    expect(signup.status).toBe(200);
    const sessionCookie = cookieFrom(signup);
    const pendingMe = await request("/api/auth/me", { cookie: sessionCookie });
    await expect(pendingMe.json()).resolves.toMatchObject({
      must_change_password: false,
      onboarding_required: true,
    });

    vi.unstubAllGlobals();
    stubEmailDelivery();
    const onboarding = await request("/api/onboarding/complete", {
      method: "POST",
      cookie: sessionCookie,
      body: {
        members: [{ name: "Social Parent", role: "Parent", login_enabled: false }],
      },
    });
    expect(onboarding.status).toBe(200);
    const finalMe = await request("/api/auth/me", { cookie: sessionCookie });
    await expect(finalMe.json()).resolves.toMatchObject({ onboarding_required: false });

    vi.unstubAllGlobals();
    const login = await startSocialFlow();
    const loginToken = await signSocialToken(
      login.state.nonce,
      "social-owner@smoke.test",
      "smoke-social-owner"
    );
    stubSocialProvider(loginToken, login.state.codeVerifier);
    const loginCallback = await app.request(
      `/api/auth/social/google/callback?code=smoke-login&state=${encodeURIComponent(login.state.state)}`,
      {
        headers: {
          cookie: `clanboard_social_state=${login.token}`,
          "cf-connecting-ip": "203.0.113.21",
        },
      }
    );
    expect(loginCallback.status).toBe(302);
    expect(loginCallback.headers.get("location")).toBe("/app");
    const loginCookie = cookieFrom(loginCallback);
    const loginMe = await request("/api/auth/me", { cookie: loginCookie });
    await expect(loginMe.json()).resolves.toMatchObject({
      must_change_password: false,
      onboarding_required: false,
    });
  });
});
