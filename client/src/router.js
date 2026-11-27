export function readClanRoute(pathname, search) {
  const sourcePath = pathname ?? (typeof window !== "undefined" ? window.location.pathname : "/");
  const sourceSearch = search ?? (typeof window !== "undefined" ? window.location.search : "");
  const path = String(sourcePath || "/").replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(sourceSearch || "");
  const match = path.match(/^\/c\/([^/]+)(?:\/(.*))?$/);
  if (match) {
    const slug = decodeURIComponent(match[1]);
    const rest = match[2] || "";
    if (/^signup\/?$/.test(rest)) return { slug, view: "signup", token: null };
    if (/^login\/?$/.test(rest)) return { slug, view: "login", token: null };
    if (/^billing(?:\/success)?\/?$/.test(rest)) {
      return { slug, view: "billing", token: null, success: /success/.test(rest) };
    }
    const invite = rest.match(/^invite(?:\/([^/]+))?\/?$/);
    if (invite) {
      return {
        slug,
        view: "invite",
        token: invite[1] ? decodeURIComponent(invite[1]) : params.get("token"),
      };
    }
    const admin = rest.match(/^admin(?:\/([^/]+))?\/?$/);
    if (admin) {
      return { slug, view: "admin", section: admin[1] ? decodeURIComponent(admin[1]) : null, token: null };
    }
    if (/^kiosk(?:\/pair)?\/?$/.test(rest)) {
      return {
        slug,
        view: "kiosk",
        pair: /pair/.test(rest),
        token: /pair/.test(rest) ? params.get("token") : null,
      };
    }
    return { slug, view: null, token: null };
  }
  if (path === "/operator") return { slug: null, view: "operator", token: null };
  if (path === "/signup") return { slug: null, view: "signup", token: null };
  if (path === "/invite") {
    return { slug: null, view: "invite", token: params.get("token") };
  }
  return { slug: null, view: null, token: null };
}

export function clanPath(slug, view = "", suffix = "") {
  const base = `/c/${encodeURIComponent(slug)}`;
  const tail = [view, suffix].filter(Boolean).join("/");
  return tail ? `${base}/${tail}` : `${base}/`;
}
