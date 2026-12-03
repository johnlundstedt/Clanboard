import { readFile } from "node:fs/promises";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

function devHomepage() {
  let html = "";
  return {
    name: "dev-homepage",
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        if (req.method !== "GET" && req.method !== "HEAD") return next();
        const url = new URL(req.url || "/", "http://localhost");
        if (url.pathname !== "/") return next();
        try {
          if (!html) html = await readFile(new URL("./public/home.html", import.meta.url), "utf8");
          res.statusCode = 200;
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.end(req.method === "HEAD" ? undefined : html);
        } catch (error) {
          next(error);
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [
    devHomepage(),
    react(),
    VitePWA({
      registerType: "autoUpdate",
      includeAssets: ["clan_board_logo.png", "clan_board_logo_192x192.png", "clan_board_logo_512x512.png"],
      manifest: {
        name: "Clan Board",
        short_name: "Clan Board",
        description: "Clan life, organized — weather, chores, meals, lists, and more for the whole household.",
        theme_color: "#2563eb",
        background_color: "#f4f6f8",
        display: "standalone",
        display_override: ["window-controls-overlay"],
        start_url: "/",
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
        globIgnores: ["demo/**"],
        navigateFallback: "/index.html",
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