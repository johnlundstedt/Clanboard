# Proposal

## Why

The marketing homepage and the application share `/`: the server shows `home.html` to signed-out visitors and the app shell to signed-in ones, based on the session cookie. One URL with two documents is hard to cache, measure, and index, signed-in users can never see the marketing page, and the installed PWA's service worker answers navigations to `/` with the cached app shell, so on a device with the PWA a signed-out visitor never reaches the marketing page. Moving the application under `/app` gives each side its own URL space before the public launch makes the current paths harder to change.

## What Changes

- `/` always serves the marketing homepage, with no session check, on both the Worker and the Node server.
- The application moves under `/app`: the board is at `/app`, and every app view moves with it (`/app/login`, `/app/signup`, `/app/social-signup`, `/app/onboarding`, `/app/invite`, `/app/kiosk`, `/app/kiosk/pair`, `/app/billing`, `/app/billing/success`, `/app/profile`, `/app/admin/*`, `/app/operator`).
- **BREAKING**: The old top-level app paths permanently redirect (301) to their `/app` equivalents with the query string preserved, so links already sent in emails, printed pairing QR codes, and bookmarks keep working.
- The PWA manifest's `scope` and `start_url` become `/app/`, and the service worker only handles navigations inside `/app`, so it never serves the marketing pages.
- URLs the server generates point into `/app`: invitation links, kiosk pairing URLs and QR codes, billing success/cancel/portal return URLs, the post-sign-in redirects of social sign-in, and the sign-in links in welcome and temporary-password emails.
- Every logout, and an expired or invalid session, sends the browser to `/app/login` instead of leaving a login form on the previous URL.
- The marketing page's "Log in" and "Sign up" links point to `/app/login` and `/app/signup`.
- `/privacy` and `/terms` are added as placeholder marketing pages (they are linked from the homepage footer today but return the app's not-found view).
- `robots.txt` disallows `/app/` and the sitemap lists the marketing pages.

Out of scope: real privacy and terms text, a separate subdomain for the app, and a session-based redirect from `/` to `/app` for PWAs installed with the old `start_url` (no production kiosks rely on it yet).

## Capabilities

### New Capabilities

- `marketing-site`: the public pages outside the application (`/`, `/privacy`, `/terms`), how they link into the app, and the guarantee that they are served the same to every visitor.
- `app-routing`: where the application lives (`/app`), the PWA scope, redirects from legacy top-level paths, and where logout and expired sessions land.

### Modified Capabilities

- `kiosk-device-pairing`: the pairing URL becomes `/app/kiosk/pair?token=...` and a paired session lands on `/app/kiosk`.
- `self-service-signup`: invitations are accepted at `/app/invite?token=...` and owners sign in at `/app/login`.
- `clan-tenancy`: the slugless entry paths become `/app` (after sign-in), `/app/invite`, and `/app/kiosk/pair`.

These deltas build on the wording introduced by the `global-email-login` change, which must be archived before this change is archived.

## Impact

- Client: `router.js` (base prefix and legacy mapping), `App.jsx` and `KioskShell.jsx` (navigation targets, logout and unauthorized handling), `vite.config.js` (manifest scope/start_url, service-worker navigation allowlist, dev homepage middleware), `public/home.html` (links), new `public/privacy.html` and `public/terms.html`, `public/robots.txt`, `public/sitemap.xml`, `scripts/check-routes.mjs`.
- Server: `worker.ts` and `index.ts` (drop the cookie split on `/`, add legacy redirects), `server/wrangler.toml` (`run_worker_first`), `modules/auth/index.js` (invite, billing, and social redirect URLs), `core/kiosk-devices.ts` (pairing URL), `core/email.ts` (sign-in links).
- External: Stripe success/cancel/return URLs change automatically because they are generated per request; social provider callback URLs are under `/api` and do not change.
- Docs: README references to app paths.
