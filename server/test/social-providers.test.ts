import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { initConfig, loadConfig } from "../src/core/config.js";
import { verifyGoogleIdentity, verifyMicrosoftIdentity } from "../src/core/social-providers.js";

function encodeBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

let privateKey: any;
let publicJwk: Record<string, unknown>;
let jwksIndex = 0;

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
    kid: "adapter-key",
    use: "sig",
    alg: "RS256",
  };
});

async function signToken(payload: Record<string, unknown>): Promise<string> {
  const encodedHeader = encodeBase64Url(
    JSON.stringify({ alg: "RS256", kid: "adapter-key", typ: "JWT" })
  );
  const encodedPayload = encodeBase64Url(JSON.stringify(payload));
  const data = `${encodedHeader}.${encodedPayload}`;
  const signature = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    privateKey,
    new TextEncoder().encode(data)
  );
  return `${data}.${encodeBase64Url(new Uint8Array(signature))}`;
}

function fetchJwks(): typeof fetch {
  return (async () =>
    ({ ok: true, json: async () => ({ keys: [publicJwk] }) }) as Response) as typeof fetch;
}

function claims(issuer: string, audience: string, overrides: Record<string, unknown> = {}) {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: issuer,
    aud: audience,
    sub: "adapter-user",
    exp: now + 600,
    nonce: "nonce-1",
    email: "Adapter.User@Example.com",
    email_verified: true,
    name: "Adapter User",
    ...overrides,
  };
}

describe("social provider adapters", () => {
  afterEach(() => {
    initConfig({});
  });

  it("maps a verified Google identity", async () => {
    jwksIndex += 1;
    const issuer = `https://accounts.google.test/${jwksIndex}`;
    initConfig({
      SOCIAL_GOOGLE_CLIENT_ID: "google-client",
      SOCIAL_GOOGLE_CLIENT_SECRET: "google-secret",
      SOCIAL_GOOGLE_CALLBACK_URL: "https://app.test/api/auth/social/google/callback",
      SOCIAL_GOOGLE_ISSUER: issuer,
      SOCIAL_GOOGLE_AUTHORIZATION_URL: `${issuer}/authorize`,
      SOCIAL_GOOGLE_TOKEN_URL: `${issuer}/token`,
      SOCIAL_GOOGLE_JWKS_URL: `${issuer}/jwks`,
    });
    const token = await signToken(claims(issuer, "google-client"));
    const identity = await verifyGoogleIdentity(token, "nonce-1", fetchJwks());
    expect(identity).toMatchObject({
      provider: "google",
      subject: "adapter-user",
      email: "adapter.user@example.com",
      name: "Adapter User",
    });
  });

  it("rejects an unverified Google email", async () => {
    jwksIndex += 1;
    const issuer = `https://accounts.google.test/${jwksIndex}`;
    initConfig({
      SOCIAL_GOOGLE_CLIENT_ID: "google-client",
      SOCIAL_GOOGLE_CLIENT_SECRET: "google-secret",
      SOCIAL_GOOGLE_CALLBACK_URL: "https://app.test/api/auth/social/google/callback",
      SOCIAL_GOOGLE_ISSUER: issuer,
      SOCIAL_GOOGLE_JWKS_URL: `${issuer}/jwks`,
    });
    const token = await signToken(claims(issuer, "google-client", { email_verified: false }));
    await expect(verifyGoogleIdentity(token, "nonce-1", fetchJwks())).rejects.toMatchObject({
      status: 401,
    });
  });

  it("maps a verified personal Microsoft identity", async () => {
    jwksIndex += 1;
    const issuer = `https://login.microsoftonline.test/consumers/${jwksIndex}/v2.0`;
    initConfig({
      SOCIAL_MICROSOFT_CLIENT_ID: "ms-client",
      SOCIAL_MICROSOFT_CLIENT_SECRET: "ms-secret",
      SOCIAL_MICROSOFT_CALLBACK_URL: "https://app.test/api/auth/social/microsoft/callback",
      SOCIAL_MICROSOFT_ISSUER: issuer,
      SOCIAL_MICROSOFT_AUTHORIZATION_URL: `${issuer}/authorize`,
      SOCIAL_MICROSOFT_TOKEN_URL: `${issuer}/token`,
      SOCIAL_MICROSOFT_JWKS_URL: `${issuer}/jwks`,
    });
    const token = await signToken(claims(issuer, "ms-client"));
    const identity = await verifyMicrosoftIdentity(token, "nonce-1", fetchJwks());
    expect(identity).toMatchObject({
      provider: "microsoft",
      subject: "adapter-user",
      email: "adapter.user@example.com",
    });
  });

  it("rejects organizational and common Microsoft authorities", () => {
    const base = {
      SOCIAL_MICROSOFT_CLIENT_ID: "ms-client",
      SOCIAL_MICROSOFT_CLIENT_SECRET: "ms-secret",
      SOCIAL_MICROSOFT_CALLBACK_URL: "https://app.test/api/auth/social/microsoft/callback",
    };
    expect(() => loadConfig({ ...base, SOCIAL_MICROSOFT_AUTHORITY: "organizations" })).toThrow();
    expect(() =>
      loadConfig({
        ...base,
        SOCIAL_MICROSOFT_ISSUER: "https://login.microsoftonline.com/common/v2.0",
      })
    ).toThrow();
  });
});
