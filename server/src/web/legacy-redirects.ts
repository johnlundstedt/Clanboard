// Before the app moved under /app, its views lived at the site root. Those
// URLs are in sent invitation emails, printed kiosk pairing QR codes, and
// bookmarks, so each one permanently redirects to the same path under /app
// with its query string intact. Used by both the Worker and the Node server.
//
// Every path here must also be listed in run_worker_first in wrangler.toml:
// otherwise the static asset runtime answers it with the app shell before the
// Worker runs (a test enforces this).
export const LEGACY_APP_PATHS = [
  "/login",
  "/signup",
  "/social-signup",
  "/onboarding",
  "/invite",
  "/kiosk",
  "/kiosk/pair",
  "/billing",
  "/billing/success",
  "/profile",
  "/admin",
  "/operator",
] as const;

// Paths whose sub-paths also redirect (/admin/members -> /app/admin/members).
export const LEGACY_APP_PREFIXES = ["/admin/"] as const;

export function legacyAppRedirect(pathname: string, search = ""): string | null {
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const known =
    (LEGACY_APP_PATHS as readonly string[]).includes(path) ||
    LEGACY_APP_PREFIXES.some((prefix) => path.startsWith(prefix));
  if (!known) return null;
  return `/app${path}${search}`;
}
