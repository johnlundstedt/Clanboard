import { beforeAll, describe, expect, it } from "vitest";
import type { SocialProviderConfig } from "../src/core/config.js";
import { verifyIdToken } from "../src/core/social-oidc.js";

function encodeBase64Url(input: string | Uint8Array): string {
  const bytes = typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBase64Url(input: string): Uint8Array {
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

function tamperSignature(token: string): string {
  const parts = token.split(".");
  const signature = decodeBase64Url(parts[2]);
  signature[0] = signature[0] === 0 ? 1 : signature[0] ^ 1;
  parts[2] = encodeBase64Url(signature);
  return parts.join(".");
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
    kid: "test-key",
    use: "sig",
    alg: "RS256",
  };
});

function provider(overrides: Partial<SocialProviderConfig> = {}): SocialProviderConfig {
  jwksIndex += 1;
  return {
    id: "google",
    label: "Google",
    clientId: "client-id",
    clientSecret: "client-secret",
    callbackUrl: "https://app.test/api/auth/social/google/callback",
    issuer: "https://issuer.test",
    audience: "client-id",
    authorizationEndpoint: "https://issuer.test/authorize",
    tokenEndpoint: "https://issuer.test/token",
    jwksUrl: `https://issuer.test/jwks/${jwksIndex}`,
    ...overrides,
  };
}

async function signToken(
  payload: Record<string, unknown>,
  header: Record<string, unknown> = { alg: "RS256", kid: "test-key", typ: "JWT" }
): Promise<string> {
  const encodedHeader = encodeBase64Url(JSON.stringify(header));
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

function claims(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Math.floor(Date.now() / 1000);
  return {
    iss: "https://issuer.test",
    aud: "client-id",
    sub: "provider-user-1",
    exp: now + 600,
    nbf: now - 10,
    nonce: "nonce-1",
    email: "Owner@Example.COM",
    email_verified: true,
    name: "Owner",
    picture: "https://example.test/owner.png",
    auth_time: now - 20,
    ...overrides,
  };
}

describe("social OIDC token verification", () => {
  it("returns a verified identity for valid claims", async () => {
    const token = await signToken(claims());
    const identity = await verifyIdToken({
      provider: provider(),
      idToken: token,
      nonce: "nonce-1",
      fetchImpl: fetchJwks(),
    });
    expect(identity).toMatchObject({
      provider: "google",
      subject: "provider-user-1",
      email: "owner@example.com",
      name: "Owner",
      photoUrl: "https://example.test/owner.png",
    });
  });

  it("rejects an invalid signature", async () => {
    const token = await signToken(claims());
    const tampered = tamperSignature(token);
    await expect(
      verifyIdToken({
        provider: provider(),
        idToken: tampered,
        nonce: "nonce-1",
        fetchImpl: fetchJwks(),
      })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects an unsupported algorithm", async () => {
    const token = await signToken(claims(), { alg: "HS256", kid: "test-key" });
    await expect(
      verifyIdToken({ provider: provider(), idToken: token, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a wrong issuer", async () => {
    const token = await signToken(claims({ iss: "https://other.test" }));
    await expect(
      verifyIdToken({ provider: provider(), idToken: token, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a wrong audience", async () => {
    const token = await signToken(claims({ aud: "other-client" }));
    await expect(
      verifyIdToken({ provider: provider(), idToken: token, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects an expired token", async () => {
    const token = await signToken(claims({ exp: Math.floor(Date.now() / 1000) - 1 }));
    await expect(
      verifyIdToken({ provider: provider(), idToken: token, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects an unverified email", async () => {
    const token = await signToken(claims({ email_verified: false }));
    await expect(
      verifyIdToken({ provider: provider(), idToken: token, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a nonce mismatch", async () => {
    const token = await signToken(claims({ nonce: "other-nonce" }));
    await expect(
      verifyIdToken({
        provider: provider(),
        idToken: token,
        nonce: "nonce-1",
        fetchImpl: fetchJwks(),
      })
    ).rejects.toMatchObject({ status: 401 });
  });

  it("rejects a missing subject or email", async () => {
    const noSubject = await signToken(claims({ sub: undefined }));
    const noEmail = await signToken(claims({ email: undefined }));
    await expect(
      verifyIdToken({ provider: provider(), idToken: noSubject, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
    await expect(
      verifyIdToken({ provider: provider(), idToken: noEmail, fetchImpl: fetchJwks() })
    ).rejects.toMatchObject({ status: 401 });
  });
});
