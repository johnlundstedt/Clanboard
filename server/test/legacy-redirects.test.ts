import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import worker from "../src/worker.js";
import {
  LEGACY_APP_PATHS,
  LEGACY_APP_PREFIXES,
  legacyAppRedirect,
} from "../src/web/legacy-redirects.js";
import { registerSitePages } from "../src/web/site-pages.js";

describe("legacyAppRedirect", () => {
  it("maps every former top-level app path into /app", () => {
    for (const path of LEGACY_APP_PATHS) {
      expect(legacyAppRedirect(path)).toBe(`/app${path}`);
    }
  });

  it("preserves the query string", () => {
    expect(legacyAppRedirect("/kiosk/pair", "?token=abc")).toBe("/app/kiosk/pair?token=abc");
    expect(legacyAppRedirect("/invite", "?token=t%2B1")).toBe("/app/invite?token=t%2B1");
    expect(legacyAppRedirect("/profile", "?security=1&social_linked=1")).toBe(
      "/app/profile?security=1&social_linked=1"
    );
  });

  it("redirects admin sections and tolerates trailing slashes", () => {
    expect(legacyAppRedirect("/admin/members")).toBe("/app/admin/members");
    expect(legacyAppRedirect("/login/")).toBe("/app/login");
    expect(legacyAppRedirect("/admin/members/")).toBe("/app/admin/members");
  });

  it("leaves everything else alone", () => {
    for (const path of [
      "/",
      "/app",
      "/app/login",
      "/privacy",
      "/terms",
      "/api/auth/me",
      "/uploads/1/a.png",
      "/c/smiths/login",
      "/loginx",
      "/administrator",
    ]) {
      expect(legacyAppRedirect(path), path).toBeNull();
    }
  });
});

describe("wrangler run_worker_first", () => {
  it("routes every legacy path through the Worker", () => {
    const toml = readFileSync(resolve(__dirname, "..", "wrangler.toml"), "utf8");
    const block = toml.match(/run_worker_first\s*=\s*\[([\s\S]*?)\]/);
    expect(block).not.toBeNull();
    const patterns = [...block![1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
    const matches = (path: string) =>
      patterns.some((p) => (p.endsWith("/*") ? path.startsWith(p.slice(0, -1)) : path === p));

    expect(matches("/")).toBe(true);
    for (const path of LEGACY_APP_PATHS) expect(matches(path), path).toBe(true);
    for (const prefix of LEGACY_APP_PREFIXES) expect(matches(`${prefix}members`), prefix).toBe(true);
    // The app itself is served straight from assets with the SPA fallback.
    expect(matches("/app")).toBe(false);
    expect(matches("/app/login")).toBe(false);
  });
});

describe("Worker entry", () => {
  const assetRequests: string[] = [];
  const env: any = {
    ASSETS: {
      fetch: async (input: string) => {
        assetRequests.push(new URL(input).pathname);
        return new Response("asset:" + new URL(input).pathname);
      },
    },
    SESSION_SECRET: "legacy-redirect-test-secret",
    ADMIN_NAME: "Admin",
    ADMIN_PASSWORD: "WorkerPass1!",
  };

  it("serves the marketing homepage at / with or without a session cookie", async () => {
    for (const cookie of [undefined, "clanboard_session=anything"]) {
      assetRequests.length = 0;
      const headers = cookie ? { cookie } : undefined;
      const res = await worker.fetch(new Request("https://worker.test/", { headers }), env);
      expect(await res.text()).toBe("asset:/home");
      expect(assetRequests).toEqual(["/home"]);
    }
  });

  it("permanently redirects legacy paths before booting the app", async () => {
    const res = await worker.fetch(new Request("https://worker.test/kiosk/pair?token=abc"), env);
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("https://worker.test/app/kiosk/pair?token=abc");
  });
});

describe("Node server site pages", () => {
  function makeApp() {
    const dir = mkdtempSync(join(tmpdir(), "clanboard-site-"));
    writeFileSync(join(dir, "home.html"), "<title>home</title>");
    writeFileSync(join(dir, "privacy.html"), "<title>privacy</title>");
    writeFileSync(join(dir, "terms.html"), "<title>terms</title>");
    const app = new Hono();
    registerSitePages(app, dir);
    app.get("*", (c) => c.html("<title>app shell</title>"));
    return app;
  }

  it("serves the marketing pages regardless of session", async () => {
    const app = makeApp();
    for (const cookie of [undefined, "clanboard_session=anything"]) {
      const headers = cookie ? { cookie } : undefined;
      expect(await (await app.request("/", { headers })).text()).toBe("<title>home</title>");
    }
    expect(await (await app.request("/privacy")).text()).toBe("<title>privacy</title>");
    expect(await (await app.request("/terms")).text()).toBe("<title>terms</title>");
  });

  it("redirects legacy paths and leaves /app to the SPA shell", async () => {
    const app = makeApp();
    const res = await app.request("/login?x=1");
    expect(res.status).toBe(301);
    expect(res.headers.get("location")).toBe("/app/login?x=1");
    expect(await (await app.request("/app/login")).text()).toBe("<title>app shell</title>");
  });
});
