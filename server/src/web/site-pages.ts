import fs from "node:fs";
import path from "node:path";
import type { Hono } from "hono";
import { legacyAppRedirect } from "./legacy-redirects.js";

// Node-server counterpart of the Worker's root handling. "/", "/privacy", and
// "/terms" are static marketing pages served the same to every visitor (the
// app lives under /app). The Workers asset runtime drops ".html" on its own;
// serveStatic does not, so the clean paths are mapped here. Former top-level
// app paths redirect permanently into /app.
export const MARKETING_PAGES = {
  "/": "home.html",
  "/privacy": "privacy.html",
  "/terms": "terms.html",
} as const;

export function registerSitePages(app: Hono<any>, publicDir: string): void {
  const pages: Record<string, string> = {};
  for (const [route, file] of Object.entries(MARKETING_PAGES)) {
    try {
      pages[route] = fs.readFileSync(path.join(publicDir, file), "utf8");
    } catch {
      // Not in this build: the path falls through to the SPA shell.
    }
  }

  app.get("*", async (c, next) => {
    const page = pages[c.req.path];
    if (page) return c.html(page, 200);
    const url = new URL(c.req.url);
    const target = legacyAppRedirect(url.pathname, url.search);
    return target ? c.redirect(target, 301) : next();
  });
}
