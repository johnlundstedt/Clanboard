// Marketing homepage gate, shared by the Worker and the container entry.
// Visitors to "/" without a valid session cookie (new visitors, search
// engines) get the static marketing page (client/public/home.html); anyone
// signed in gets the app shell as before, so wall displays and installed PWAs
// keep opening straight into Clanboard.
import type { DbClient } from "../core/db.js";
import { resolveClanBySlug } from "../core/clans.js";
import { sessionCookieName, verifySession, type SessionData } from "./session.js";

async function sessionFromCookie(
  cookieHeader: string | null | undefined,
  secret: string
): Promise<SessionData | null> {
  if (!cookieHeader) return null;
  const prefix = sessionCookieName + "=";
  const part = cookieHeader.split(/;\s*/).find((p) => p.startsWith(prefix));
  if (!part) return null;
  try {
    return await verifySession(secret, decodeURIComponent(part.slice(prefix.length)));
  } catch {
    return null;
  }
}

export async function hasValidSession(cookieHeader: string | null | undefined, secret: string): Promise<boolean> {
  return !!(await sessionFromCookie(cookieHeader, secret));
}

export function clanSlugFromPath(path: string): string | null {
  const match = /^\/c\/([^/]+)(?:\/.*)?$/.exec(path);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export type EntryClanResult =
  | { status: 200; slug: string; clanId: number }
  | { status: 404 | 409 };

export async function resolveEntryClan(
  db: DbClient,
  path: string,
  cookieHeader: string | null | undefined,
  secret: string
): Promise<EntryClanResult> {
  const slug = clanSlugFromPath(path);
  if (!slug) return { status: 404 };
  const clan = await resolveClanBySlug(db, slug);
  if (!clan) return { status: 404 };
  const session = await sessionFromCookie(cookieHeader, secret);
  if (session && session.clanId !== clan.id) return { status: 409 };
  return { status: 200, slug, clanId: clan.id };
}
