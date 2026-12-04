import type { SocialProviderConfig } from "./config.js";
import { normalizeEmail } from "./email-address.js";
import { unauthorized } from "./errors.js";

export interface VerifiedSocialIdentity {
  provider: SocialProviderConfig["id"];
  subject: string;
  email: string;
  emailVerifiedAt: string;
  name: string | null;
  photoUrl: string | null;
}

interface JwtHeader {
  alg?: unknown;
  kid?: unknown;
}

interface JwtPayload {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  exp?: unknown;
  nbf?: unknown;
  nonce?: unknown;
  email?: unknown;
  email_verified?: unknown;
  name?: unknown;
  picture?: unknown;
  auth_time?: unknown;
}

interface JwkSet {
  keys?: unknown;
}

interface RsaJwk {
  kty?: string;
  kid?: string;
  use?: string;
  alg?: string;
  n?: string;
  e?: string;
  [key: string]: unknown;
}

const JWKS_TTL_MS = 5 * 60 * 1000;
const jwksCache = new Map<string, { keys: RsaJwk[]; fetchedAt: number }>();

function encodeBase64Url(input: string | Uint8Array | ArrayBuffer): string {
  const bytes =
    typeof input === "string"
      ? new TextEncoder().encode(input)
      : input instanceof Uint8Array
        ? input
        : new Uint8Array(input);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function decodeBase64Url(value: string): Uint8Array {
  let clean = value.replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4) clean += "=";
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function decodeJson<T>(part: string): T {
  return JSON.parse(new TextDecoder().decode(decodeBase64Url(part))) as T;
}

async function loadJwks(
  provider: SocialProviderConfig,
  fetchImpl: typeof fetch,
  force: boolean
): Promise<RsaJwk[]> {
  const cached = jwksCache.get(provider.jwksUrl);
  if (!force && cached && Date.now() - cached.fetchedAt < JWKS_TTL_MS) return cached.keys;

  const response = await fetchImpl(provider.jwksUrl);
  if (!response.ok) throw unauthorized("Invalid provider token");
  let body: JwkSet;
  try {
    body = (await response.json()) as JwkSet;
  } catch {
    throw unauthorized("Invalid provider token");
  }
  if (!Array.isArray(body.keys)) throw unauthorized("Invalid provider token");
  const keys = body.keys.filter((key): key is RsaJwk => !!key && typeof key === "object");
  jwksCache.set(provider.jwksUrl, { keys, fetchedAt: Date.now() });
  return keys;
}

async function signingKey(
  provider: SocialProviderConfig,
  kid: string | undefined,
  fetchImpl: typeof fetch
): Promise<RsaJwk> {
  let keys = await loadJwks(provider, fetchImpl, false);
  let key = keys.find(
    (candidate) =>
      candidate.kty === "RSA" &&
      candidate.use === "sig" &&
      (kid === undefined || candidate.kid === kid)
  );
  if (!key && kid) {
    keys = await loadJwks(provider, fetchImpl, true);
    key = keys.find(
      (candidate) => candidate.kty === "RSA" && candidate.use === "sig" && candidate.kid === kid
    );
  }
  if (!key) throw unauthorized("Invalid provider token");
  return key;
}

function audienceMatches(aud: unknown, audience: string): boolean {
  if (typeof aud === "string") return aud === audience;
  return Array.isArray(aud) && aud.some((value) => value === audience);
}

export interface VerifyIdTokenInput {
  provider: SocialProviderConfig;
  idToken: string;
  nonce?: string;
  fetchImpl?: typeof fetch;
  now?: () => number;
}

export async function verifyIdToken(input: VerifyIdTokenInput): Promise<VerifiedSocialIdentity> {
  const parts = input.idToken.split(".");
  if (parts.length !== 3) throw unauthorized("Invalid provider token");
  const [encodedHeader, encodedPayload, encodedSignature] = parts as [string, string, string];

  let header: JwtHeader;
  let payload: JwtPayload;
  try {
    header = decodeJson<JwtHeader>(encodedHeader);
    payload = decodeJson<JwtPayload>(encodedPayload);
  } catch {
    throw unauthorized("Invalid provider token");
  }
  if (header.alg !== "RS256") throw unauthorized("Invalid provider token");

  const jwk = await signingKey(
    input.provider,
    typeof header.kid === "string" ? header.kid : undefined,
    input.fetchImpl ?? globalThis.fetch
  );
  const key = await crypto.subtle.importKey(
    "jwk",
    jwk as any,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["verify"]
  );
  const valid = await crypto.subtle.verify(
    "RSASSA-PKCS1-v1_5",
    key,
    decodeBase64Url(encodedSignature),
    new TextEncoder().encode(`${encodedHeader}.${encodedPayload}`)
  );
  if (!valid) throw unauthorized("Invalid provider token");

  const nowSeconds = Math.floor((input.now?.() ?? Date.now()) / 1000);
  if (payload.iss !== input.provider.issuer) throw unauthorized("Invalid provider token");
  if (!audienceMatches(payload.aud, input.provider.audience)) {
    throw unauthorized("Invalid provider token");
  }
  if (typeof payload.exp !== "number" || payload.exp <= nowSeconds) {
    throw unauthorized("Invalid provider token");
  }
  if (payload.nbf !== undefined && (typeof payload.nbf !== "number" || payload.nbf > nowSeconds)) {
    throw unauthorized("Invalid provider token");
  }
  if (input.nonce && payload.nonce !== input.nonce) throw unauthorized("Invalid provider token");
  if (typeof payload.sub !== "string" || !payload.sub) throw unauthorized("Invalid provider token");

  const email = normalizeEmail(payload.email);
  const verified = payload.email_verified === true || payload.email_verified === "true";
  if (!email || !verified) throw unauthorized("Invalid provider token");

  const verifiedAtSeconds =
    typeof payload.auth_time === "number" && payload.auth_time > 0
      ? payload.auth_time
      : nowSeconds;
  return {
    provider: input.provider.id,
    subject: payload.sub,
    email,
    emailVerifiedAt: new Date(verifiedAtSeconds * 1000).toISOString(),
    name: typeof payload.name === "string" && payload.name.trim() ? payload.name.trim() : null,
    photoUrl: typeof payload.picture === "string" && payload.picture.trim() ? payload.picture.trim() : null,
  };
}
