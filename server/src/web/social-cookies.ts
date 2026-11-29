import type { Context } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import type { SocialProviderId } from "../core/config.js";
import { signValue, verifyValue } from "./session.js";

export type SocialFlowPurpose = "login" | "link";

export interface SocialAuthState {
  purpose: SocialFlowPurpose;
  provider: SocialProviderId;
  state: string;
  nonce: string;
  codeVerifier: string;
  userId?: number;
  clanId?: number;
  exp: number;
}

export interface SocialPendingState {
  purpose: "pending-signup";
  provider: SocialProviderId;
  identityId: number;
  email: string;
  name?: string | null;
  exp: number;
}

export type SocialCookieState = SocialAuthState | SocialPendingState;
export type SocialCookiePurpose = SocialCookieState["purpose"];
type WithoutExp<T> = T extends unknown ? Omit<T, "exp"> : never;
export type SocialCookieInput = WithoutExp<SocialCookieState>;

export const socialCookieName = "clanboard_social_state";
export const SOCIAL_COOKIE_TTL_MS = 10 * 60 * 1000;

export async function signSocialCookie(
  secret: string,
  data: SocialCookieInput,
  ttlMs = SOCIAL_COOKIE_TTL_MS
): Promise<string> {
  return signValue(secret, data, ttlMs);
}

export async function verifySocialCookie<T extends SocialCookieState>(
  secret: string,
  token: string,
  purpose: SocialCookiePurpose
): Promise<T | null> {
  const value = await verifyValue<SocialCookieState>(secret, token);
  if (!value || value.purpose !== purpose) return null;
  return value as T;
}

export async function setSocialCookie(
  c: Context,
  secret: string,
  data: SocialCookieInput,
  cookieSecure = false,
  ttlMs = SOCIAL_COOKIE_TTL_MS
): Promise<void> {
  const token = await signSocialCookie(secret, data, ttlMs);
  setCookie(c, socialCookieName, token, {
    httpOnly: true,
    sameSite: "Lax",
    path: "/",
    maxAge: Math.floor(ttlMs / 1000),
    secure: cookieSecure,
  });
}

export async function readSocialCookie<T extends SocialCookieState>(
  c: Context,
  secret: string,
  purpose: SocialCookiePurpose
): Promise<T | null> {
  const token = getCookie(c, socialCookieName);
  if (!token) return null;
  return verifySocialCookie<T>(secret, token, purpose);
}

export function clearSocialCookie(c: Context): void {
  deleteCookie(c, socialCookieName, { path: "/" });
}
