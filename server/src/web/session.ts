// HMAC-signed session cookie. Portable over Node and Cloudflare Workers:
// uses only Web Crypto + atob/btoa globals, no node built-ins.

import type { ImpersonationSessionData } from "../core/impersonation.js";

export const sessionCookieName = "clanboard_session";
export const operatorSessionCookieName = "clanboard_operator_session";
export const impersonationCookieName = "clanboard_impersonation_session";

export interface SessionData {
  userId: number;
  clanId: number;
  kioskDeviceId?: number | null;
  exp: number;
}

export interface OperatorSessionData {
  operatorId: number;
  exp: number;
}

function bytesToB64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
}

function b64UrlToBytes(s: string): Uint8Array {
  let clean = s.replace(/-/g, "+").replace(/_/g, "/");
  while (clean.length % 4) clean += "=";
  const bin = atob(clean);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return new Uint8Array(sig);
}

export async function signValue<T extends object>(
  secret: string,
  data: T,
  ttlMs: number
): Promise<string> {
  const value = { ...data, exp: Date.now() + ttlMs };
  const payload = bytesToB64Url(new TextEncoder().encode(JSON.stringify(value)));
  const sig = bytesToB64Url(await hmac(secret, payload));
  return `${payload}.${sig}`;
}

export async function verifyValue<T extends { exp?: number }>(
  secret: string,
  token: string
): Promise<T | null> {
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = bytesToB64Url(await hmac(secret, payload));
  if (sig !== expected) return null;
  try {
    const value = JSON.parse(new TextDecoder().decode(b64UrlToBytes(payload))) as T;
    if (typeof value.exp === "number" && value.exp > Date.now()) return value;
  } catch {
    return null;
  }
  return null;
}

export async function signSession(
  secret: string,
  data: { userId: number; clanId: number; kioskDeviceId?: number | null },
  ttlMs = 30 * 24 * 3600 * 1000
): Promise<string> {
  const session: SessionData = {
    userId: data.userId,
    clanId: data.clanId,
    ...(Number.isInteger(data.kioskDeviceId) && data.kioskDeviceId! > 0
      ? { kioskDeviceId: data.kioskDeviceId }
      : {}),
    exp: Date.now() + ttlMs,
  };
  const payload = bytesToB64Url(new TextEncoder().encode(JSON.stringify(session)));
  const sig = bytesToB64Url(await hmac(secret, payload));
  return `${payload}.${sig}`;
}

export async function verifySession(secret: string, token: string): Promise<SessionData | null> {
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = bytesToB64Url(await hmac(secret, payload));
  if (sig !== expected) return null;
  try {
    const session = JSON.parse(new TextDecoder().decode(b64UrlToBytes(payload))) as SessionData;
    if (
      Number.isInteger(session.userId) &&
      session.userId > 0 &&
      Number.isInteger(session.clanId) &&
      session.clanId > 0 &&
      typeof session.exp === "number" &&
      session.exp > Date.now() &&
      (session.kioskDeviceId === undefined ||
        session.kioskDeviceId === null ||
        (Number.isInteger(session.kioskDeviceId) && session.kioskDeviceId > 0))
    ) {
      return session;
    }
  } catch {
    // malformed payload
  }
  return null;
}

export async function signOperatorSession(
  secret: string,
  data: { operatorId: number },
  ttlMs = 12 * 3600 * 1000
): Promise<string> {
  const session: OperatorSessionData = {
    operatorId: data.operatorId,
    exp: Date.now() + ttlMs,
  };
  const payload = bytesToB64Url(new TextEncoder().encode(JSON.stringify(session)));
  const sig = bytesToB64Url(await hmac(secret, payload));
  return `${payload}.${sig}`;
}

export async function verifyOperatorSession(
  secret: string,
  token: string
): Promise<OperatorSessionData | null> {
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = bytesToB64Url(await hmac(secret, payload));
  if (sig !== expected) return null;
  try {
    const session = JSON.parse(new TextDecoder().decode(b64UrlToBytes(payload))) as OperatorSessionData;
    if (
      Number.isInteger(session.operatorId) &&
      session.operatorId > 0 &&
      typeof session.exp === "number" &&
      session.exp > Date.now()
    ) {
      return session;
    }
  } catch {
    // malformed payload
  }
  return null;
}

export async function signImpersonationSession(
  secret: string,
  data: ImpersonationSessionData
): Promise<string> {
  const payload = bytesToB64Url(new TextEncoder().encode(JSON.stringify(data)));
  const sig = bytesToB64Url(await hmac(secret, payload));
  return `${payload}.${sig}`;
}

export async function verifyImpersonationSession(
  secret: string,
  token: string
): Promise<ImpersonationSessionData | null> {
  const i = token.lastIndexOf(".");
  if (i <= 0) return null;
  const payload = token.slice(0, i);
  const sig = token.slice(i + 1);
  const expected = bytesToB64Url(await hmac(secret, payload));
  if (sig !== expected) return null;
  try {
    const session = JSON.parse(
      new TextDecoder().decode(b64UrlToBytes(payload))
    ) as ImpersonationSessionData;
    if (
      typeof session.id === "string" &&
      session.id.length > 0 &&
      Number.isInteger(session.operatorId) &&
      session.operatorId > 0 &&
      Number.isInteger(session.clanId) &&
      session.clanId > 0 &&
      Number.isInteger(session.userId) &&
      session.userId > 0 &&
      session.readOnly === true &&
      typeof session.exp === "number" &&
      session.exp > Date.now()
    ) {
      return session;
    }
  } catch {
    // malformed payload
  }
  return null;
}