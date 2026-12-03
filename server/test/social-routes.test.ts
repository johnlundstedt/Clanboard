import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Hono } from "hono";
import { eq } from "drizzle-orm";
import { resetRateLimits } from "../src/core/abuse.js";
import { initConfig } from "../src/core/config.js";
import { hashPassword } from "../src/core/auth.js";
import { initContainerDb } from "../src/core/container-db.js";
import authModule from "../src/modules/auth/index.js";
import { createSecurity } from "../src/web/helpers.js";
import { initSecurity } from "../src/web/security.js";
import { signSession } from "../src/web/session.js";
import {
  signSocialCookie,
  verifySocialCookie,
  type SocialAuthState,
} from "../src/web/social-cookies.js";
import {
  createOrRefreshPendingIdentity,
  linkIdentityToUser,
} from "../src/core/social-identities.js";
import {
  auditEntries,
  billingIdentities,
  clans,
  externalIdentities,
  users,
} from "../src/schema.js";
import {
  closeD1,
  makeD1Database,
  makeSqliteDatabase,
  type TestDatabase,
} from "./helpers/db.js";

const SECRET = "social-route-secret";
const ISSUER = "https://social.test/issuer";
const TOKEN_URL = "https://social.test/token";
const JWKS_URL = "https://social.test/jwks";
const CALLBACK_URL = "https://app.test/api/auth/social/google/callback";

function encodeBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

let privateKey: any;
let publicJwk: Record<string, unknown>;

async function signToken(
  nonce: string,
  overrides: { email?: string; subject?: string } = {}
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = encodeBase64Url(
    JSON.stringify({ alg: "RS256", kid: "route-key", typ: "JWT" })
  );
  const payload = encodeBase64Url(
    JSON.stringify({
      iss: ISSUER,
      aud: "google-client",
      sub: overrides.subject ?? "google-route-user",
      exp: now + 600,
      nonce,
      email: overrides.email ?? "owner@example.test",
      email_verified: true,
      name: "Owner",
    })
  );
  const data = `${header}.${payload}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(data)
  );
  return `${data}.${encodeBase64Url(new Uint8Array(signature))}`;
}

function stubProvider(idToken: string, expectedVerifier: string): void {
  vi.stubGlobal(
    "fetch",
    async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url === TOKEN_URL) {
        const body = new URLSearchParams(String(init?.body ?? ""));
        expect(body.get("code_verifier")).toBe(expectedVerifier);
        expect(body.get("grant_type")).toBe("authorization_code");
        return new Response(JSON.stringify({ id_token: idToken }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url === JWKS_URL) {
        return new Response(JSON.stringify({ keys: [publicJwk] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    }
  );
}

const backends = [
  { name: "sqlite", make: makeSqliteDatabase },
  { name: "d1", make: makeD1Database },
];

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
  privateKey = pair.privateKey;
  publicJwk = {
    ...(await crypto.subtle.exportKey("jwk", pair.publicKey)),
    kid: "route-key",
    use: "sig",
    alg: "RS256",
  };

  initConfig({
    SESSION_SECRET: SECRET,
    SOCIAL_GOOGLE_CLIENT_ID: "google-client",
    SOCIAL_GOOGLE_CLIENT_SECRET: "google-secret",
    SOCIAL_GOOGLE_CALLBACK_URL: CALLBACK_URL,
    SOCIAL_GOOGLE_ISSUER: ISSUER,
    SOCIAL_GOOGLE_AUTHORIZATION_URL: `${ISSUER}/authorize`,
    SOCIAL_GOOGLE_TOKEN_URL: TOKEN_URL,
    SOCIAL_GOOGLE_JWKS_URL: JWKS_URL,
  });
});

for (const backend of backends) {
  describe(`social auth routes (${backend.name})`, () => {
    let db: TestDatabase;
    let app: Hono;

    function bindApp(): void {
      initContainerDb(db.db);
      initSecurity(createSecurity(db.db, SECRET));
      app = new Hono();
      app.route("/api/auth", authModule.app);
    }

    beforeAll(async () => {
      db = await backend.make();
      bindApp();
    });

  afterAll(async () => {
    await db.close();
    if (backend.name === "d1") await closeD1();
  });

  beforeEach(async () => {
    if (backend.name === "d1") {
      await closeD1();
      db = await backend.make();
      bindApp();
    } else {
      await db.reset();
    }
    resetRateLimits();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function seedUser(email = "owner@example.test", passwordHash: string | null = null) {
    return db.db
      .insert(users)
      .values({
        clanId: 1,
        name: "Owner",
        email,
        loginEnabled: true,
        passwordHash,
        mustChangePassword: true,
      })
      .returning()
      .get();
  }

  async function startFlow() {
    const response = await app.request("/api/auth/social/google/start", {
      headers: { "cf-connecting-ip": "203.0.113.20" },
    });
    const setCookie = response.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(
      setCookie.match(/clanboard_social_state=([^;]+)/)?.[1] ?? ""
    );
    const state = await verifySocialCookie<SocialAuthState>(SECRET, token, "login");
    expect(state).not.toBeNull();
    return { response, token, state: state as SocialAuthState };
  }

  async function startLinkFlow(sessionToken: string) {
    const response = await app.request("/api/auth/social/google/start?intent=link", {
      headers: {
        cookie: `clanboard_session=${sessionToken}`,
        "cf-connecting-ip": "203.0.113.30",
      },
    });
    const setCookie = response.headers.get("set-cookie") ?? "";
    const token = decodeURIComponent(
      setCookie.match(/clanboard_social_state=([^;]+)/)?.[1] ?? ""
    );
    const state = await verifySocialCookie<SocialAuthState>(SECRET, token, "link");
    expect(state).not.toBeNull();
    return { response, token, state: state as SocialAuthState };
  }

  function cookieHeader(token: string): string {
    return `clanboard_social_state=${encodeURIComponent(token)}`;
  }

  it("starts a PKCE flow with a signed, purpose-scoped cookie", async () => {
    const { response, state } = await startFlow();
    expect(response.status).toBe(302);
    const location = new URL(response.headers.get("location") ?? "");
    expect(location.searchParams.get("client_id")).toBe("google-client");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("code_challenge")).toBeTruthy();
    expect(location.searchParams.get("state")).toBe(state.state);
    expect(state.purpose).toBe("login");
  });

  it("completes a valid callback with a clan-bound session", async () => {
    const user = await seedUser();
    const { state, token } = await startFlow();
    const idToken = await signToken(state.nonce);
    stubProvider(idToken, state.codeVerifier);
    const response = await app.request(
      `/api/auth/social/google/callback?code=code-1&state=${encodeURIComponent(state.state)}`,
      { headers: { cookie: cookieHeader(token), "cf-connecting-ip": "203.0.113.21" } }
    );
    expect(response.status, await response.clone().text()).toBe(302);
    expect(response.headers.get("location")).toBe("/app");
    const sessionCookie = response.headers.get("set-cookie") ?? "";
    expect(sessionCookie).toContain("clanboard_session=");
    const identity = await db.db
      .select()
      .from(externalIdentities)
      .where(eq(externalIdentities.providerSubject, "google-route-user"))
      .get();
    expect(identity?.userId).toBe(user.id);
    const stored = await db.db.select().from(users).where(eq(users.id, user.id)).get();
    expect(stored?.mustChangePassword).toBe(false);
  });

  it("rejects missing, mismatched, reused, and expired state", async () => {
    const missing = await app.request("/api/auth/social/google/callback?code=code-1", {
      headers: { "cf-connecting-ip": "203.0.113.22" },
    });
    expect(missing.status).toBe(400);

    const { state, token } = await startFlow();
    const mismatched = await app.request(
      "/api/auth/social/google/callback?code=code-1&state=wrong",
      { headers: { cookie: cookieHeader(token), "cf-connecting-ip": "203.0.113.23" } }
    );
    expect(mismatched.status).toBe(400);

    const idToken = await signToken(state.nonce);
    stubProvider(idToken, state.codeVerifier);
    const valid = await app.request(
      `/api/auth/social/google/callback?code=code-1&state=${encodeURIComponent(state.state)}`,
      { headers: { cookie: cookieHeader(token), "cf-connecting-ip": "203.0.113.24" } }
    );
    expect(valid.status).toBe(302);
    const reused = await app.request(
      `/api/auth/social/google/callback?code=code-1&state=${encodeURIComponent(state.state)}`,
      { headers: { cookie: cookieHeader(token), "cf-connecting-ip": "203.0.113.25" } }
    );
    expect(reused.status).toBe(400);

    const expiredToken = await signSocialCookie(
      SECRET,
      {
        purpose: "login",
        provider: "google",
        state: "expired-state",
        nonce: "expired-nonce",
        codeVerifier: "expired-verifier",
      },
      -1000
    );
    const expired = await app.request(
      "/api/auth/social/google/callback?code=code-1&state=expired-state",
      { headers: { cookie: cookieHeader(expiredToken), "cf-connecting-ip": "203.0.113.26" } }
    );
    expect(expired.status).toBe(400);
  });

  it("rejects provider errors", async () => {
    const response = await app.request(
      "/api/auth/social/google/callback?error=access_denied&state=x",
      { headers: { "cf-connecting-ip": "203.0.113.27" } }
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toMatchObject({ code: "provider_denied" });
  });

  async function pendingSocialCookie() {
    const pending = await createOrRefreshPendingIdentity(db.db, {
      provider: "google",
      subject: "pending-owner",
      email: "pending@example.test",
      emailVerifiedAt: "2026-01-01T00:00:00.000Z",
      name: "Pending Owner",
      photoUrl: null,
    });
    const token = await signSocialCookie(SECRET, {
      purpose: "pending-signup",
      provider: "google",
      identityId: pending.id,
      email: pending.email ?? "pending@example.test",
      name: "Pending Owner",
    });
    return { pending, token };
  }

  it("returns pending social signup details for prefilling", async () => {
    const { token } = await pendingSocialCookie();
    const response = await app.request("/api/auth/social/pending", {
      headers: { cookie: cookieHeader(token) },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      provider: "google",
      email: "pending@example.test",
      name: "Pending Owner",
    });
  });

  it("completes pending social signup without email configuration", async () => {
    const { pending, token } = await pendingSocialCookie();
    const response = await app.request("/api/auth/social/signup", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookieHeader(token),
        "cf-connecting-ip": "203.0.113.28",
      },
      body: JSON.stringify({ clan_name: "New Clan", admin_name: "Pending Owner" }),
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<string, unknown>;
    expect(body).not.toHaveProperty("temporaryPassword");
    expect(response.headers.get("set-cookie") ?? "").toContain("clanboard_session=");

    const identity = await db.db
      .select()
      .from(externalIdentities)
      .where(eq(externalIdentities.id, pending.id))
      .get();
    expect(identity?.userId).toBeTruthy();
    const billing = await db.db
      .select()
      .from(billingIdentities)
      .where(eq(billingIdentities.email, "pending@example.test"))
      .get();
    expect(billing?.verifiedAt).toBeTruthy();
  });

  it("leaves no partial writes when pending social signup validation fails", async () => {
    const { token } = await pendingSocialCookie();
    const before = {
      clans: (await db.db.select().from(clans).all()).length,
      billing: (await db.db.select().from(billingIdentities).all()).length,
      users: (await db.db.select().from(users).all()).length,
    };
    const response = await app.request("/api/auth/social/signup", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: cookieHeader(token),
        "cf-connecting-ip": "203.0.113.29",
      },
      body: JSON.stringify({ clan_name: "  ", admin_name: "Pending Owner" }),
    });
    expect(response.status).toBe(400);
    expect((await db.db.select().from(clans).all()).length).toBe(before.clans);
    expect((await db.db.select().from(billingIdentities).all()).length).toBe(before.billing);
    expect((await db.db.select().from(users).all()).length).toBe(before.users);
  });

  it("links from an authenticated flow and unlinks with audited results", async () => {
    const user = await seedUser("member@example.test", await hashPassword("Strong!Pass1"));
    const sessionToken = await signSession(SECRET, { userId: user.id, clanId: user.clanId });
    const { token, state } = await startLinkFlow(sessionToken);
    expect(state.purpose).toBe("link");
    expect(state.userId).toBe(user.id);

    const idToken = await signToken(state.nonce, {
      email: "linked@example.test",
      subject: "google-link-user",
    });
    stubProvider(idToken, state.codeVerifier);
    const callback = await app.request(
      `/api/auth/social/google/callback?code=code-link&state=${encodeURIComponent(state.state)}`,
      {
        headers: {
          cookie: `${cookieHeader(token)}; clanboard_session=${sessionToken}`,
          "cf-connecting-ip": "203.0.113.31",
        },
      }
    );
    expect(callback.status).toBe(302);
    expect(callback.headers.get("location")).toBe("/app/profile?security=1&social_linked=1");

    const linked = await db.db
      .select()
      .from(externalIdentities)
      .where(eq(externalIdentities.providerSubject, "google-link-user"))
      .get();
    expect(linked?.userId).toBe(user.id);
    const linkAudit = await db.db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, "social_identity_linked"))
      .all();
    expect(linkAudit).toHaveLength(1);

    const unlink = await app.request("/api/auth/social/unlink", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `clanboard_session=${sessionToken}`,
        "cf-connecting-ip": "203.0.113.32",
      },
      body: JSON.stringify({ provider: "google" }),
    });
    expect(unlink.status).toBe(200);
    expect(await unlink.json()).toMatchObject({ ok: true, password: true, providers: [] });
    const after = await db.db
      .select()
      .from(externalIdentities)
      .where(eq(externalIdentities.id, linked!.id))
      .all();
    expect(after).toHaveLength(0);
    const unlinkAudit = await db.db
      .select()
      .from(auditEntries)
      .where(eq(auditEntries.action, "social_identity_unlinked"))
      .all();
    expect(unlinkAudit).toHaveLength(1);
  });

  it("rejects unlinking the last sign-in method", async () => {
    const user = await seedUser();
    const pending = await createOrRefreshPendingIdentity(db.db, {
      provider: "google",
      subject: "last-method",
      email: user.email ?? "owner@example.test",
      emailVerifiedAt: "2026-01-01T00:00:00.000Z",
      name: "Owner",
      photoUrl: null,
    });
    await linkIdentityToUser(db.db, pending.id, user.id, user.clanId);
    const sessionToken = await signSession(SECRET, { userId: user.id, clanId: user.clanId });
    const response = await app.request("/api/auth/social/unlink", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `clanboard_session=${sessionToken}`,
        "cf-connecting-ip": "203.0.113.33",
      },
      body: JSON.stringify({ provider: "google" }),
    });
    expect(response.status).toBe(409);
    const still = await db.db
      .select()
      .from(externalIdentities)
      .where(eq(externalIdentities.id, pending.id))
      .all();
    expect(still).toHaveLength(1);
  });

  it("rejects unlinking a provider owned by another user", async () => {
    const owner = await seedUser("owner@example.test");
    const other = await seedUser("other@example.test");
    const pending = await createOrRefreshPendingIdentity(db.db, {
      provider: "google",
      subject: "foreign-provider",
      email: "other@example.test",
      emailVerifiedAt: "2026-01-01T00:00:00.000Z",
      name: "Other",
      photoUrl: null,
    });
    await linkIdentityToUser(db.db, pending.id, other.id, other.clanId);
    const sessionToken = await signSession(SECRET, { userId: owner.id, clanId: owner.clanId });
    const response = await app.request("/api/auth/social/unlink", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie: `clanboard_session=${sessionToken}`,
        "cf-connecting-ip": "203.0.113.34",
      },
      body: JSON.stringify({ provider: "google" }),
    });
    expect(response.status).toBe(404);
  });
  });
}
