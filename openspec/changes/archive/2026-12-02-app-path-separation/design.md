# Design

## Context

- The client is one Vite single-page app (`client/index.html`) with a hand-written router (`client/src/router.js`) that maps `window.location.pathname` to a view. Navigation goes through one `navigate(path)` callback in `App.jsx`.
- The marketing homepage is a static file, `client/public/home.html`, copied to `dist/home.html` at build time.
- Production runs as a Cloudflare Worker with static assets (`server/wrangler.toml`). Static assets are served before the Worker unless the path is listed in `run_worker_first`; paths that match no asset get `dist/index.html` (`not_found_handling = "single-page-application"`) without the Worker running. Today `/` is in `run_worker_first`, and the Worker picks `/` (app shell) or `/home` (marketing) from the session cookie.
- Self-hosted installs run the Node server (`server/src/index.ts`), which mirrors that cookie split and then serves static files with an SPA fallback. Both runtimes must behave the same.
- `vite-plugin-pwa` generates `/sw.js` with `navigateFallback: "/index.html"` for every navigation except `/api` and `/uploads`. The manifest has `start_url: "/"` and no explicit scope.
- The server builds app URLs as `${siteUrl}/invite?...`, `${base}/billing/success`, `pairingUrl: "/kiosk/pair?token=..."`, and redirects `/`, `/profile?...`, `/social-signup` after social sign-in. Social provider callbacks are under `/api/auth/social/*`.
- All three logout handlers clear the session and set `user` to `null` without navigating, so the login form is rendered at whatever URL was current.

## Goals / Non-Goals

**Goals:**
- One code path per concern shared by the Worker and the Node server (root page, legacy redirects).
- Keep the change mostly mechanical in client view code: views keep calling `navigate("/admin")`-style app-relative paths.

**Non-Goals:**
- Moving static assets (`/assets/*`, logos, `/sw.js`) under `/app`.
- A `?next=` return-to parameter after re-login.
- Real privacy/terms content, or any marketing page beyond the three listed.

## Decisions

### 1. The app prefix is a router concern; Vite `base` stays `/`

`router.js` exports `APP_BASE = "/app"` and two helpers: `appPath(p)` turns an app-relative path (`/admin/members`) into a URL (`/app/admin/members`), and `readClanRoute` strips the prefix before matching. Any pathname outside `/app` reads as `notfound`. `navigate()` in `App.jsx` calls `appPath()`, so existing call sites keep their app-relative strings.

*Alternative:* Vite `base: "/app/"`. Rejected: it moves every asset URL (`/app/assets/...`, logos referenced by `home.html`, the manifest icons) and the service worker file, adding churn and coupling marketing pages to app-built assets for no routing benefit.

### 2. `/` serves `home.html` unconditionally in both runtimes

- Worker: keep `/` in `run_worker_first` and always answer it with `env.ASSETS.fetch("/home")`; remove the `hasValidSession` call. It still runs before `ensureApp`, so it does not boot the app.
- Node server: `app.get("/")` always returns `homeContent` when present.
- Vite dev: the existing `devHomepage` middleware already serves `home.html` at `/`; extend it to serve `privacy.html` and `terms.html` at `/privacy` and `/terms`.

*Alternative:* make the marketing page the build's `dist/index.html` and move the app shell to `dist/app/index.html`. Rejected: the Workers asset runtime's SPA fallback always serves the root `index.html`, so unknown `/app/*` paths would get the marketing page.

`/privacy` and `/terms` need no server code: they are static files in `client/public/`, and the Workers asset runtime's default HTML handling serves `privacy.html` at `/privacy`. The Node server's `serveStatic` does not drop `.html` extensions, so it maps the two paths explicitly, next to `/`.

### 3. Legacy redirects live in one server module, listed in `run_worker_first`

A new `server/src/web/legacy-redirects.ts` exports `legacyAppRedirect(pathname, search): string | null`, which returns `/app<pathname><search>` for the fixed list of former app paths (`/login`, `/signup`, `/social-signup`, `/onboarding`, `/invite`, `/kiosk`, `/kiosk/pair`, `/billing`, `/billing/success`, `/profile`, `/admin`, `/admin/*`, `/operator`) and `null` otherwise. The Worker calls it for GET/HEAD before `ensureApp` and returns a 301; the Node server registers it as middleware before `serveStatic`. The same paths are added to `run_worker_first`, because otherwise the asset runtime answers them with the SPA shell without running the Worker.

*Alternatives:* a Cloudflare `_redirects` file (Workers-only, so the Node server would drift), or a client-side redirect in the router (not a real 301, and requires the app bundle to load first). Both rejected.

The Vite dev server does not redirect legacy paths; local development uses `/app` URLs.

### 4. Service worker and manifest are scoped to `/app`

In `vite.config.js`: manifest `scope: "/app"` and `start_url: "/app"`, and `workbox.navigateFallbackAllowlist: [/^\/app(\/|$)/]`. A scope of `"/app"` rather than `"/app/"` is deliberate: scope matching is a string prefix, and `"/app/"` would leave `/app` itself, the launch URL, outside the scope. The only paths the shorter prefix also covers (`/apple`, ...) do not exist. The service worker file stays at `/sw.js` (registration scope narrowed to `/app`). Subresource fetches from app pages still go through it, so precached `/assets/*` keep working offline. Marketing `.html` files are added to `globIgnores` so they are not precached into the app cache.

The app shell is precached as `/app` and `navigateFallback` is `/app`, not `/index.html`. The Workers asset runtime answers `/index.html` with a redirect to `/`, which is now always the marketing page, so a worker that precached `/index.html` stored the homepage and served it for every `/app` navigation. `/app` returns `index.html` on both the Worker (SPA fallback) and the Node server. A `manifestTransforms` entry renames the precached `index.html` to `app`.

### 5. One `endSession(reason)` in `App.jsx`

The three logout handlers, `fh:unauthorized`, and `fh:impersonation-expired` call a single function that halts realtime, clears the client session, and calls `history.replaceState` to `/app/login`, or `/app/operator` for impersonation expiry. `replaceState`, not `pushState`, so Back does not return to a page that needs the old session.

`fh:unauthorized` also fires when the first session probe returns 401 on a public view (`/app/invite`, `/app/signup`, `/app/social-signup`, `/app/kiosk/pair`, `/app/login`, `/app/operator`). On those views the handler clears state but does not change the URL; otherwise opening an invitation while signed out would bounce to the login form. The public-view list lives next to the routes in `router.js`.

After sign-in the existing `handleAuthDone` already navigates to the board or onboarding, which, through `appPath`, becomes `/app` or `/app/onboarding`.

### 6. Server-generated URLs use a shared `APP_BASE`

`server/src/core/app-paths.ts` exports `APP_BASE = "/app"` and `appUrl(path)`. It is used by `kiosk-devices.ts` (`pairingUrl`), the auth module (invite URL, checkout success/cancel, portal return, the three social redirects), and `email.ts` (invite link, plus "Sign in at `<site>/app/login`" in welcome and temporary-password emails). Social callback URLs are unchanged because they are under `/api`.

### 7. Marketing pages share one stylesheet

The inline `<style>` in `home.html` moves to `client/public/marketing.css`, which `home.html`, `privacy.html`, and `terms.html` all link. The placeholder pages reuse the homepage's header and footer and say plainly that the text is a placeholder.

## Risks / Trade-offs

- **Browsers with the current service worker keep answering `/` with the app shell.** The new `/app`-scoped worker is a separate registration, so it does not replace the old `/`-scoped one. → The app bundle unregisters any registration whose scope is the site root on startup and, if it was loaded outside `/app` (i.e. the old worker served it for a marketing URL), reloads so the real page comes from the network. That cleanup is not immediate: until the browser's update check replaces the root registration's `/sw.js` with the new worker, the old worker keeps serving its precached old shell (which lacks the cleanup) for `/`, `/privacy`, `/terms`, and `/app`. In a headless Chromium check this took about two navigations; after that `/` came from the network, the new bundle loaded and removed the root registration, and only the `/app` registration remained. Accepted because no production kiosks exist yet.
- **The `run_worker_first` list and `legacyAppRedirect` list can drift.** → A server test reads `wrangler.toml` and asserts that every legacy path is listed.
- **Public-view detection in `fh:unauthorized` is a second list of routes.** → It is defined in `router.js` next to the route table, and `check-routes.mjs` covers it.
- **Unknown non-`/app` paths (for example `/pricing`) render the app's not-found view inside the app shell.** → Accepted for now; a marketing 404 page can come with the first new marketing page.
- **Email copy changes.** → "Sign in at" links now point at `/app/login`; check the tests that assert email bodies.

## Migration Plan

1. Deploy the Worker and client together (one `wrangler deploy`). Legacy URLs redirect immediately, so links in existing emails, Stripe sessions in progress, and printed QR codes keep working.
2. Installed PWAs pick up the new manifest and service worker on their next visit. iOS home-screen icons keep the old `start_url` of `/`, which now opens the marketing page; reinstalling fixes it. No production kiosks exist yet (decision recorded during exploration).
3. Rollback: redeploy the previous version. Links generated in the meantime use `/app/...`, which the previous version's SPA fallback serves as the not-found view, so roll back only shortly after a failed deploy.

## Open Questions

- Final privacy and terms text, and who owns it.
