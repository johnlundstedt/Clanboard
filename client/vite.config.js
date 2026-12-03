import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

// Marketing pages are static files outside the app. In production the Worker
// (and the Node server) serve them at these clean paths; mirror that in dev.
const devMarketingPages = {
  "/": "home.html",
  "/privacy": "privacy.html",
  "/terms": "terms.html",
};

// `vite preview` serves the production build, so it reads the built copies.
function serveMarketingPages(baseDir) {
  return async (req, res, next) => {
    if (req.method !== "GET" && req.method !== "HEAD") return next();
    const url = new URL(req.url || "/", "http://localhost");
    const file = devMarketingPages[url.pathname];
    if (!file) return next();
    try {
      const html = await readFile(new URL(`${baseDir}/${file}`, import.meta.url), "utf8");
      res.statusCode = 200;
      res.setHeader("Content-Type", "text/html; charset=utf-8");
      res.end(req.method === "HEAD" ? undefined : html);
    } catch (error) {
      next(error);
    }
  };
}

function devHomepage() {
  return {
    name: "dev-homepage",
    configureServer(server) {
      server.middlewares.use(serveMarketingPages("./public"));
    },
    configurePreviewServer(server) {
      server.middlewares.use(serveMarketingPages("./dist"));
    },
  };
}

export default defineConfig({
  plugins: [
    devHomepage(),
    react(),
    VitePWA({
      registerType: "autoUpdate",
      // The service worker only serves the app under /app, never the marketing
      // pages at /, /privacy, and /terms. "/app" (not "/app/") so the launch URL
      // /app is itself in scope.
      scope: "/app",
      includeAssets: ["clan_board_logo.png", "clan_board_logo_192x192.png", "clan_board_logo_512x512.png"],
      manifest: {
        name: "Clan Board",
        short_name: "Clan Board",
        description: "Clan life, organized — weather, chores, meals, lists, and more for the whole household.",
        theme_color: "#2563eb",
        background_color: "#f4f6f8",
        display: "standalone",
        display_override: ["window-controls-overlay"],
        start_url: "/app",
        scope: "/app",
        icons: [
          { src: "/clan_board_logo_192x192.png", sizes: "192x192", type: "image/png" },
          { src: "/clan_board_logo_512x512.png", sizes: "512x512", type: "image/png" },
          { src: "/clan_board_logo_512x512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
      workbox: {
        globPatterns: ["**/*.{js,css,html,png,svg,woff2}"],
        // Demo household avatars ship in every build so the demo site can serve
        // them, but installed apps never need them offline.
        // Marketing pages are always fetched from the network.
        globIgnores: ["demo/**", "home.html", "privacy.html", "terms.html"],
        // Precache the app shell as /app, not /index.html: Cloudflare's asset
        // runtime answers /index.html with a redirect to "/", which is the
        // marketing homepage, so precaching it would serve the homepage for
        // every /app navigation. /app returns index.html on both servers.
        manifestTransforms: [
          async (entries) => ({
            manifest: entries.map((entry) => (entry.url === "index.html" ? { ...entry, url: "app" } : entry)),
            warnings: [],
          }),
        ],
        navigateFallback: "/app",
        navigateFallbackAllowlist: [/^\/app(\/|$)/],
        navigateFallbackDenylist: [/^\/api\//, /^\/uploads\//],
        runtimeCaching: [
          {
            // The app is live data behind a poll/change contract; never serve
            // stale API responses, even offline.
            urlPattern: ({ url }) => url.pathname.startsWith("/api"),
            handler: "NetworkOnly",
          },
        ],
      },
    }),
  ],
  server: {
    proxy: {
      "/api": "http://localhost:3001",
      "/uploads": "http://localhost:3001",
      "/ws": {
        target: "ws://localhost:3001",
        ws: true,
      },
    },
  },
});