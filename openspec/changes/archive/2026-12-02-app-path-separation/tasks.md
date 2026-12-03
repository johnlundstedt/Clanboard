# Tasks

## 1. Client router under `/app`

- [x] 1.1 In `client/src/router.js`, add `APP_BASE = "/app"` and `appPath(path)`, make `readClanRoute` strip the prefix before matching (so `/app` → home, `/app/admin/members` → admin/members), and return `notfound` for any pathname outside `/app`; update `router.d.ts`; verify `npm run test:routes` passes with `client/scripts/check-routes.mjs` rewritten to the `/app/...` cases, plus cases asserting `/login`, `/admin`, and `/c/smiths/login` read as `notfound`.
- [x] 1.2 Export the list of public views (login, signup, social-signup, invite, kiosk pair, operator) from `router.js` as `isPublicRoute(route)`; verify `check-routes.mjs` asserts it is true for each public view and false for home, admin, profile, billing, onboarding, and kiosk.
- [x] 1.3 Make `navigate()` in `client/src/App.jsx` push `appPath(path)` so existing app-relative call sites (`navigate("/admin")`, `navigate("/kiosk/pair")`, …) land under `/app`; replace any raw `window.location`/`href` assignments to app paths in `client/src` with `appPath`; verify `grep -rnE "(href|location)[^;]*\"/(login|signup|invite|kiosk|billing|profile|admin|operator|onboarding|social-signup)" client/src` finds nothing and `npm run build` succeeds.
- [x] 1.4 Update `client/scripts/check-social-signup.mjs` and any other client check that asserts top-level app paths; verify `npm test` in `client/` passes.

## 2. Session end lands on `/app/login`

- [x] 2.1 Add `endSession(target)` in `App.jsx` that halts realtime, clears the API session and client state, and `history.replaceState`s to `target`; route the user-menu logout, the `KioskShell` `onLogout`, and the onboarding "Log out" button through it with `/app/login`, and `fh:impersonation-expired` with `/app/operator`; verify manually that logging out from `/app/admin/members` shows the login form at `/app/login` and Back does not return to admin.
- [x] 2.2 Make the `fh:unauthorized` handler call `endSession("/app/login")` unless `isPublicRoute(route)` is true, in which case it clears state without changing the URL; verify manually that opening `/app/invite?token=…` signed out stays on the invitation, and that expiring the session cookie on `/app/profile` lands on `/app/login`.
- [x] 2.3 Verify the "next user" scenario manually: log out from `/app/admin/members`, sign in as a different member, and confirm the browser opens `/app` (or `/app/onboarding`).

## 3. PWA scope

- [x] 3.1 In `client/vite.config.js`, set the manifest `scope: "/app"` and `start_url: "/app"`, set the service worker registration scope to `/app`, add `navigateFallbackAllowlist: [/^\/app(\/|$)/]`, and add `home.html`, `privacy.html`, and `terms.html` to `globIgnores`; verify after `npm run build` that `dist/manifest.webmanifest` has the new scope and start URL, `dist/sw.js` contains the allowlist, and the marketing HTML files are not in its precache list.
- [x] 3.2 Verify in a browser with a production build served locally: install the app, confirm it launches at `/app`, and confirm that navigating to `/` and `/privacy` loads the marketing pages (the DevTools Network panel shows them coming from the network, not the service worker).
- [x] 3.3 Unregister any service worker registered at the site root (the pre-`/app` worker) on app startup, reloading when the page was loaded outside `/app`; verify the build passes and the browser check in 3.2 starts from a profile that had the old root-scoped worker.

## 4. Marketing pages

- [x] 4.1 Move the inline `<style>` from `client/public/home.html` to `client/public/marketing.css` and link it; verify the homepage looks unchanged in the dev server.
- [x] 4.2 Point every "Log in" link in `home.html` to `/app/login` and every sign-up call to action to `/app/signup`; verify `grep -nE 'href="/(login|signup)"' client/public/home.html` finds nothing.
- [x] 4.3 Add `client/public/privacy.html` and `client/public/terms.html` using the homepage header, footer, and `marketing.css`, each with a link back to `/` and a visible placeholder notice; verify both open from the homepage footer in the dev server.
- [x] 4.4 Extend the `devHomepage` middleware in `vite.config.js` to serve `privacy.html` and `terms.html` at `/privacy` and `/terms`; verify `curl -s localhost:5173/privacy` returns the privacy page during `npm run dev`.
- [x] 4.5 Update `client/public/robots.txt` to disallow `/app/`, `/api/`, `/uploads/` (dropping `/login`) and add `/privacy` and `/terms` to `client/public/sitemap.xml`; verify both files by inspection after build.

## 5. Server: root page and legacy redirects

- [x] 5.1 Add `server/src/web/legacy-redirects.ts` with `legacyAppRedirect(pathname, search)` returning `/app<path><search>` for the legacy path list in design.md and `null` otherwise; verify a new `server/test/legacy-redirects.test.ts` covers each legacy path, query preservation (`/kiosk/pair?token=abc`), `/admin/members`, trailing slashes, and `null` for `/`, `/app/login`, `/privacy`, `/api/auth/me`, and `/c/smiths/login`.
- [x] 5.2 In `server/src/worker.ts`, serve `/home` for `/` unconditionally (remove the `hasValidSession` branch), and return a 301 from `legacyAppRedirect` for GET/HEAD before `ensureApp`; add the legacy paths to `run_worker_first` in `server/wrangler.toml`; verify a test asserts that every path `legacyAppRedirect` handles is matched by a `run_worker_first` entry, and that the Worker fetch returns `home.html` for `/` with and without a session cookie.
- [x] 5.3 In `server/src/index.ts`, return `home.html` for `/` regardless of session, serve `privacy.html` and `terms.html` at `/privacy` and `/terms`, and add the legacy-redirect middleware before `serveStatic`; verify `server/test/fresh-install.smoke.test.ts` (or a new Node static test) asserts `/` is the homepage with and without a session, `/privacy` and `/terms` return their pages, and `/login?x=1` is a 301 to `/app/login?x=1`.
- [x] 5.4 Remove `hasValidSession` if nothing else uses it; verify `npm run typecheck` in `server/` passes.

## 6. Server-generated URLs

- [x] 6.1 Add `server/src/core/app-paths.ts` with `APP_BASE` and `appUrl(path)`; use it for `pairingUrl` in `core/kiosk-devices.ts`; verify `server/test/kiosk-devices.test.ts` and `kiosk-device.routes.test.ts` assert `/app/kiosk/pair?token=…`.
- [x] 6.2 In `server/src/modules/auth/index.js`, use `appUrl` for the invite URL, checkout success and cancel URLs, the billing portal return URL, and the social sign-in redirects (`/app`, `/app/profile?security=1&social_linked=1`, `/app/social-signup`); verify `billing.test.ts`, `social-routes.test.ts`, `two-clan.integration.test.ts`, and `onboarding.test.ts` assert the `/app` forms.
- [x] 6.3 In `server/src/core/email.ts`, point the invitation link to `/app/invite?token=…` and the welcome and temporary-password "Sign in at" links to `<site>/app/login`; verify the email-body tests assert the new links.
- [x] 6.4 Verify `grep -rnE "['\`\"]/(invite|kiosk/pair|billing|profile|social-signup)" server/src` finds only `/api` routes and the legacy-redirect list, and `npm test` in `server/` passes.

## 7. Documentation

- [x] 7.1 Update `README.md` (landing text, the route table, signup/billing/operator/kiosk paragraphs) and `docs/spec.md` tenant entry points to the `/app/...` paths and describe `/` as the marketing page; note that old paths redirect; verify `npm run test:config-docs` in `client/` passes.

## 8. Integration check

- [x] 8.1 Build the client and run `wrangler dev` against `client/dist`; verify end to end: `/` shows marketing signed in and signed out; homepage Log in and Sign up reach `/app/login` and `/app/signup`; `/kiosk/pair?token=…` 301s to `/app/kiosk/pair?token=…` and pairs a display that lands on `/app/kiosk`; logging out from the kiosk shows `/app/login`; `/privacy` and `/terms` render.
- [x] 8.2 Verify `openspec validate app-path-separation --strict` passes.

## Workflow follow-up

- Archive `global-email-login` before archiving this change, because the `kiosk-device-pairing` and `self-service-signup` deltas here build on its wording.
- Archive this change after review, then confirm the main `kiosk-device-pairing` and `self-service-signup` specs show the `/app` paths and the new `marketing-site` and `app-routing` specs exist.
