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
