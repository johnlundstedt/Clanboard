// The application lives under /app; everything outside it belongs to the
// marketing site (served as static pages) or the API. Views use app-relative
// paths ("/admin/members") and go through appPath() to get the real URL.
export const APP_BASE = "/app";

export function appPath(path = "/") {
  const relative = String(path || "/");
  if (relative === "/" || relative === "") return APP_BASE;
  return `${APP_BASE}${relative.startsWith("/") ? relative : `/${relative}`}`;
}

// Views a signed-out visitor may legitimately sit on. A 401 from the session
// probe on one of these must not bounce the visitor to the login form.
const PUBLIC_VIEWS = new Set(["login", "signup", "social-signup", "invite", "operator"]);

export function isPublicRoute(route) {
  if (!route) return false;
  if (route.view === "kiosk") return !!route.pair;
  return PUBLIC_VIEWS.has(route.view);
}

export function readClanRoute(pathname, search) {
  const sourcePath = pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  const sourceSearch = search ?? (typeof window !== "undefined" ? window.location.search : "");
  const fullPath = String(sourcePath || "/").replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(sourceSearch || "");

  if (fullPath !== APP_BASE && !fullPath.startsWith(`${APP_BASE}/`)) {
    return { view: "notfound", token: null };
  }
  const path = fullPath.slice(APP_BASE.length) || "/";

  if (path === "/") return { view: "home", token: null };
  if (path === "/login") return { view: "login", token: null };
  if (path === "/signup") return { view: "signup", token: null };
  if (path === "/social-signup") return { view: "social-signup", token: null };
  if (path === "/onboarding") return { view: "onboarding", token: null };
  if (path === "/invite") return { view: "invite", token: params.get("token") };
  if (path === "/kiosk") return { view: "kiosk", pair: false, token: null };
  if (path === "/kiosk/pair") {
    return { view: "kiosk", pair: true, token: params.get("token") };
  }
  if (path === "/billing") return { view: "billing", success: false, token: null };
  if (path === "/billing/success") return { view: "billing", success: true, token: null };
  if (path === "/profile") {
    return {
      view: "profile",
      token: null,
      security: params.get("security") === "1",
      socialLinked: params.get("social_linked") === "1",
    };
  }
  if (path === "/admin") return { view: "admin", section: null, token: null };
  const admin = path.match(/^\/admin\/([^/]+)$/);
  if (admin) {
    return { view: "admin", section: decodeURIComponent(admin[1]), token: null };
  }
  if (path === "/operator") return { view: "operator", token: null };
  return { view: "notfound", token: null };
}
