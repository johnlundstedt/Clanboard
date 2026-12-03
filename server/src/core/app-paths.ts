// The application lives under /app; the site root is the marketing site.
// Every link the server hands out for a user to open in the app goes through
// appUrl so it lands inside /app (mirrors client/src/router.js appPath).
export const APP_BASE = "/app";

export function appUrl(path = "/"): string {
  if (!path || path === "/") return APP_BASE;
  return `${APP_BASE}${path.startsWith("/") ? path : `/${path}`}`;
}

// Absolute form for emails and payment-provider return URLs.
export function absoluteAppUrl(siteUrl: string, path = "/"): string {
  return `${siteUrl.replace(/\/+$/, "")}${appUrl(path)}`;
}
