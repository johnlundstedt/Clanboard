# Clanboard

A self-hosted family calendar, tasks, lists, and meal-plan dashboard.
Single Docker container. SQLite database. No external services required
to run the core app (Google Calendar + weather are optional integrations).

## Architecture

- `server/` — Node.js (Express) API + module registry + SQLite (better-sqlite3)
- `client/` — React (Vite) single-page app, built to static files and served by the server
- Modules (Calendar, Tasks, Lists, Meal Plan, Dashboard, Admin) each self-register
  routes + DB migrations + nav entries via `server/src/modules/registry.js`

## First run

On first launch with an empty database, the server creates the initial clan and
admin from `ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD`
(default `admin1234` — change this!). `ADMIN_EMAIL` is the admin's globally
unique login username. This is the bootstrap path for upgraded installations;
subsequently created clans come from public signup and are not tied to those
variables. The initial clan starts with the placeholder name "My Clan"; rename it
in Admin → Basic Settings (each clan's name is set there, never from the
environment).

The site root `/` is the marketing homepage for every visitor; the app itself
lives under `/app`. New clans start at `/app/signup`, which emails a temporary
password; invitations use `/app/invite?token=…`. Clans have their own
members, settings, quotas, billing identity, modules, and wall displays, but no
public clan URL.

Set `SITE_URL` in the deployment config so invite, temporary-password, welcome,
and Stripe return links use the correct public host. The legacy per-clan
`site_url` setting is only used when `SITE_URL` is unset.

### Configuration

The container reads configuration from environment variables (`docker run -e`,
your compose file, or your secret store). There is no `.env` file loader in the
image; keep secrets out of the image and out of version control.

| Variable | Default | Purpose |
| --- | --- | --- |
| `SESSION_SECRET` | development-only fallback | Signs session cookies; set this in production |
| `SITE_URL` | `https://clanboard.app` | Canonical public origin for email links and Stripe return URLs |
| `PORT` | `3001` | HTTP port |
| `DATA_DIR` | `./data` | SQLite database and uploads directory |
| `ADMIN_EMAIL` | `admin@clanboard.local` | Globally unique login email for the bootstrap admin |
| `ADMIN_NAME` / `ADMIN_PASSWORD` | `Admin` / `admin1234` | Bootstrap admin display name and password; change the password |
| `OPERATOR_USERNAME` | built-in default | Instance operator username |
| `OPERATOR_SECRET` / `OPERATOR_PASSWORD` / `INSTANCE_OPERATOR_SECRET` | unset | Operator secret; operator bootstrap is skipped unless username and secret exist |
| `RESEND_API_KEY` | unset | Sends temporary passwords, invitations, and password-reset messages |
| `TRIAL_DAYS` | `30` | Length of a new clan's trial after first login |
| `INVITE_TTL_HOURS` | configured default | Invitation validity window |
| `DELETION_GRACE_DAYS` | `30` | Grace period before operators export/anonymize/delete a clan without override |
| `QUOTA_MEMBERS` | `10` | Default member limit for new clans |
| `QUOTA_CALENDARS` | `5` | Default calendar connection limit for new clans |
| `QUOTA_UPLOAD_BYTES` | `104857600` | Default upload budget per clan, in bytes |
| `SIGNUP_RATE_LIMIT` / `RATE_LIMIT_WINDOW_SECONDS` | configured defaults | Signup abuse controls |
| `CAPTCHA_*` | unset | Optional signup CAPTCHA settings |
| `STRIPE_SECRET_KEY` | unset | Stripe API key; billing is unavailable until set |
| `STRIPE_WEBHOOK_SECRET` | unset | Verifies Stripe webhook signatures |
| `STRIPE_PRICE_MONTHLY` | unset | Stripe Price ID for the monthly plan |
| `STRIPE_PRICE_YEARLY` | unset | Stripe Price ID for the yearly plan |
| `MODERATION_ENABLED` | `1` | Enables server-side content moderation; `0`, `false`, `no`, `off`, or `disabled` turns enforcement off |
| `SOCIAL_GOOGLE_CLIENT_ID` / `SOCIAL_GOOGLE_CLIENT_SECRET` / `SOCIAL_GOOGLE_CALLBACK_URL` | unset | Google OAuth client and callback; all three are required together |
| `SOCIAL_MICROSOFT_CLIENT_ID` / `SOCIAL_MICROSOFT_CLIENT_SECRET` / `SOCIAL_MICROSOFT_CALLBACK_URL` | unset | Personal Microsoft OAuth client and callback; all three are required together |

Numeric values must be positive integers, except `DELETION_GRACE_DAYS`, which
may be zero. Provider secret keys and webhook
secrets are server-only and are never returned to the browser.

Content moderation rejects new clan-visible text with a generic
family-friendly-language error and a stable field/code descriptor. Existing
content is never scanned or rewritten: policy changes are forward-only, and
restarting with `MODERATION_ENABLED` disabled allows writes while leaving
stored content and policy terms intact. Clan admins can add allow terms
and extra blocked terms for their own clan; instance operators manage global
blocked terms. If an allowed term was flagged in synced calendar text, its flag
is refreshed automatically without a manual resync. Credentials, API keys,
password-reset values, and private operator support notes are excluded.

#### Social sign-in (Google / personal Microsoft)

Register the exact callback URL for each provider:

- Google: `https://<host>/api/auth/social/google/callback`
- Microsoft: `https://<host>/api/auth/social/microsoft/callback`

Set the required variables for a provider to enable its sign-in button:

| Google | Microsoft | Purpose |
| --- | --- | --- |
| `SOCIAL_GOOGLE_CLIENT_ID` | `SOCIAL_MICROSOFT_CLIENT_ID` | OAuth client/application ID |
| `SOCIAL_GOOGLE_CLIENT_SECRET` | `SOCIAL_MICROSOFT_CLIENT_SECRET` | Server-only client secret |
| `SOCIAL_GOOGLE_CALLBACK_URL` | `SOCIAL_MICROSOFT_CALLBACK_URL` | Absolute HTTP(S) callback URL registered with the provider |

When `SITE_URL` is set, every social callback URL must use the same origin;
a mismatch is rejected at boot. Use a Microsoft Entra application configured
for personal Microsoft accounts (consumers), not a work/school tenant.
`SOCIAL_MICROSOFT_AUTHORITY` may be set to `consumers`; any other authority is
rejected.

Endpoint overrides are optional and must be absolute HTTP(S) URLs:
`SOCIAL_GOOGLE_ISSUER`, `SOCIAL_GOOGLE_AUTHORIZATION_URL`,
`SOCIAL_GOOGLE_TOKEN_URL`, `SOCIAL_GOOGLE_JWKS_URL`, and the matching
`SOCIAL_MICROSOFT_ISSUER`, `SOCIAL_MICROSOFT_AUTHORIZATION_URL`,
`SOCIAL_MICROSOFT_TOKEN_URL`, `SOCIAL_MICROSOFT_JWKS_URL`. Defaults target
Google accounts and the Microsoft `consumers` endpoints. Microsoft overrides
must remain on `/consumers/` endpoints.

`GOOGLE_API_KEY` is the separate calendar API key; it does not enable Google
social sign-in. Client secrets and social state cookies are server-only and are
never returned to the browser.

## URLs and sessions

| Path | Purpose |
| --- | --- |
| `/` | Marketing homepage (the same for every visitor) |
| `/privacy`, `/terms` | Privacy policy and terms (placeholders) |
| `/app` | The board for the signed-in clan |
| `/app/login` | Email/password sign-in; every logout lands here |
| `/app/signup` | Create a new clan |
| `/app/social-signup` | Finish social signup after a verified provider callback |
| `/app/profile` | Personal settings and social sign-in links |
| `/app/onboarding` | First-login family and wall-display setup |
| `/app/invite?token=…` | Accept an invitation |
| `/app/admin[/section]` | Clan admin |
| `/app/billing`, `/app/billing/success` | Billing and checkout return |
| `/app/kiosk` | Wall display |
| `/app/kiosk/pair?token=…` | Pair a new wall display from a QR code |
| `/app/operator` | Instance operator console |

The former top-level app paths (`/login`, `/invite?token=…`, `/kiosk/pair?token=…`,
`/admin/…`, and so on) permanently redirect to the same path under `/app` with the
query string kept, so older emails, printed pairing QR codes, and bookmarks keep
working. The installed app (PWA) is scoped to `/app` and opens there.

A signed-in browser session belongs to exactly one clan. Old tenant-prefixed
URLs return 404 and never switch tenant context; log out and log back in with a
different email to use a different clan. Kiosk sessions are bound further to one
wall display and show an unpaired screen if that device is revoked.

## Signup, trial, and billing

New clans are created at `/app/signup`, which requires configured email delivery and
does not open a session. The server emails a temporary password; the owner's
first successful login activates the trial, then the forced password change and
`/app/onboarding` wizard configure family members and an optional wall display. One
trial is allowed per billing email. Member, calendar, and upload quotas come from
the environment defaults or the clan's billing override.

Set the Stripe secret key, webhook secret, monthly Price ID, and yearly Price ID
to enable billing. Configure the webhook endpoint at
`/api/auth/billing/webhook`; checkout returns to `/app/billing/success`, and the
billing portal is opened from that clan's Billing screen. Payment failures
and expired trials restrict member-facing changes. Ownership transfers are
performed in Admin > Billing and require another active admin.

## Operator console

Set `OPERATOR_USERNAME` and one of `OPERATOR_SECRET`, `OPERATOR_PASSWORD`, or
`INSTANCE_OPERATOR_SECRET`, then sign in at `/app/operator`. Operators can list and
manage clans, plans, quotas, billing identities, signup state, and instance
audit entries. Operator impersonation is short-lived and read-only by default;
it is visibly marked in the UI and audited.

## Wall displays

Use Admin > Wall displays to add a device. The UI generates the QR code locally
from a 15-minute pairing URL and also shows a manual fallback code. Pairing at
`/app/kiosk/pair?token=…` creates a hidden per-device user and binds the
session to that device. Regenerating replaces the credential, revoking
immediately invalidates sessions and shows the unpaired screen, and the admin
list shows status and last-seen time. There is no shared wall-display password
and no backend QR service.

## Local development

```bash
# terminal 1 — API server with hot reload
cd server && npm install && npm run dev

# terminal 2 — frontend dev server (proxies /api + /ws to :3001)
cd client && npm install && npm run dev
```

Visit http://localhost:5173 for the marketing homepage and http://localhost:5173/app for the app

Public signup requires working email delivery. Set `RESEND_API_KEY`, or add the
Resend API key in Admin settings, before testing signup; the signup route rejects
requests when no sender is configured.

## Production (single container)

```bash
docker build -t clanboard .
docker run -p 3001:3001 -e SESSION_SECRET=change-me -e ADMIN_EMAIL=admin@example.com -e ADMIN_PASSWORD=change-me \
  -e OPERATOR_USERNAME=operator -e OPERATOR_SECRET=change-me-too \
  -e SOCIAL_GOOGLE_CLIENT_ID=... -e SOCIAL_GOOGLE_CLIENT_SECRET=... \
  -e SOCIAL_GOOGLE_CALLBACK_URL=https://clanboard.example/api/auth/social/google/callback \
  -v $(pwd)/data:/app/data clanboard
```

Visit http://localhost:3001

## Cloudflare (Workers + D1 + R2)

The same portable core also runs on Cloudflare's free tier as a single Worker
(`server/src/worker.ts`): the React build (`client/dist`) is served as Workers
static assets, D1 is the database, and R2 holds uploaded photos. The schema
and module migrations are applied idempotently at worker boot from embedded
SQL, so there is no separate migration step for Cloudflare.

Wrangler needs Node ≥ 22; deploy from `server/` (`server/wrangler.toml` holds
the D1 + R2 bindings, custom domains, and the 15-minute sync cron):

```bash
cd server && npm install
npm run db:gen-schema                # embed drizzle SQL for the Worker (no fs on Workers)
( cd ../client && npm install && npm run build )   # produces client/dist
npx wrangler secret put SESSION_SECRET
npx wrangler secret put ADMIN_EMAIL
npx wrangler secret put ADMIN_PASSWORD
npx wrangler secret put OPERATOR_USERNAME
npx wrangler secret put OPERATOR_SECRET
npx wrangler secret put RESEND_API_KEY
# Optional social sign-in configuration (set all three per enabled provider):
npx wrangler secret put SOCIAL_GOOGLE_CLIENT_ID
npx wrangler secret put SOCIAL_GOOGLE_CLIENT_SECRET
npx wrangler secret put SOCIAL_GOOGLE_CALLBACK_URL
npx wrangler secret put SOCIAL_MICROSOFT_CLIENT_ID
npx wrangler secret put SOCIAL_MICROSOFT_CLIENT_SECRET
npx wrangler secret put SOCIAL_MICROSOFT_CALLBACK_URL
# Optional tenant/billing configuration (defaults apply when unset):
npx wrangler secret put TRIAL_DAYS
npx wrangler secret put DELETION_GRACE_DAYS
npx wrangler secret put QUOTA_MEMBERS
npx wrangler secret put QUOTA_CALENDARS
npx wrangler secret put QUOTA_UPLOAD_BYTES
npx wrangler secret put STRIPE_SECRET_KEY
npx wrangler secret put STRIPE_WEBHOOK_SECRET
npx wrangler secret put STRIPE_PRICE_MONTHLY
npx wrangler secret put STRIPE_PRICE_YEARLY
npx wrangler deploy                  # worker + assets + clanboard.app/www custom domains + cron
```

`SITE_URL` is public config, not a secret: set it in `[vars]` in
`server/wrangler.toml`, and define it again in each Wrangler environment because
`vars` are not inherited. A staging environment should use its own public origin,
for example `https://test.clanboard.app`.

On first boot against an empty D1, the worker creates the initial admin with the
`ADMIN_EMAIL` login username and the `ADMIN_PASSWORD` secret.

### Public demo environment

The public demo is a separate Wrangler environment named `demo` at
`https://demo.clanboard.app`. It uses its own D1 database, R2 bucket, secrets,
and `SITE_URL = "https://demo.clanboard.app"`; it never shares application data
with the production Worker. Sign in with `demo@clanboard.app` / `Demo1234!` for
owner access to the seeded `Fraser` clan: Claire, Jamie, Brianna, William, and
Frances. Visitors may change data until the next reset.

The demo keeps the normal `*/15 * * * *` module-job cron and adds
`0 */6 * * *` for resets. `DEMO_MODE`, `DEMO_RESET_ENABLED`, and
`DEMO_RESET_CRON` are declared in `[env.demo.vars]` with the exact value
`DEMO_RESET_CRON = "0 */6 * * *"`. Production declares none of these vars and
has no six-hour cron, so production data is never reset.

Deployment prerequisites: create a dedicated D1 database and R2 bucket, replace
the placeholder `database_id` in `[[env.demo.d1_databases]]`, attach the
`demo.clanboard.app` custom domain, and set environment secrets with commands
such as `npx wrangler secret put SESSION_SECRET --env demo`. Optional social,
billing, and email integrations are out of scope for the demo; the shared owner
account is seeded by SQL. Deploy the generated SQL and Worker from `server/`:

```bash
npm run db:gen-demo-reset
npx wrangler deploy --env demo
```

`server/sql/demo-reset.sql` is the single source of truth. D1 applies the
generated statements as a batch, and the local SQLite command wraps them in a
transaction. To verify or recover a local database, run:

```bash
cd server
npm run db:demo-reset
DATA_DIR=/tmp/clanboard-demo npm run db:demo-reset
```

After editing the SQL source, regenerate `server/src/db/demo-reset-sql.ts` with
`npm run db:gen-demo-reset`. If a scheduled reset fails, disable
`DEMO_RESET_ENABLED` in `[env.demo.vars]` or remove `0 */6 * * *` from
`[env.demo.triggers].crons`, redeploy, restore a known-good demo D1 backup, then
re-enable the reset. Production requires no rollback because it has no demo
bindings, flags, or reset cron.

## Before a tenant-schema upgrade

The tenant migration is a maintenance-window operation. It is not safe to run
old and new versions against the same database, so take a checkpointed backup
and rehearse the upgrade on a copy before deploying.

### SQLite (container)

1. Stop the container (or the dev server) so no writes are in flight.
2. Copy the database and its WAL files together:

   ```bash
   mkdir -p /tmp/clanboard-rehearsal
   cp /path/to/data/clanboard.db* /tmp/clanboard-rehearsal/
   ```

3. Apply migrations to the copy and confirm it exits successfully:

   ```bash
   DATA_DIR=/tmp/clanboard-rehearsal npm --prefix server run db:migrate:sqlite
   ```

4. Back up uploads separately (`data/uploads` under `DATA_DIR`); the database
   copy does not include member photos.

5. Start the upgraded server against that copy with `DATA_DIR` pointing at it
   and check that each clan's members, tasks, lists, meals, settings, roles,
    module flags, audit history, and wall displays are still present and scoped
    to the right signed-in session. To roll back, stop the server and restore the
    copied files.

### D1 (Worker)

1. Export the live database to a checkpointed SQL file:

   ```bash
   cd server
   npx wrangler d1 export clanboard --remote --output /tmp/clanboard-pre-tenant.sql
   ```

2. Restore that export into a separate local persistence directory and boot a
   staging Worker against it:

   ```bash
   npx wrangler d1 execute clanboard --local --persist-to /tmp/clanboard-rehearsal \
     --file /tmp/clanboard-pre-tenant.sql
   npx wrangler dev --local --persist-to /tmp/clanboard-rehearsal
   ```

3. Back up the R2 bucket separately; the D1 export does not include member
   photos.

4. Exercise the same per-clan checks against staging, including a second clan,
   upload access, realtime updates, and kiosk pairing. To roll back, redeploy
   the previous Worker against the pre-upgrade D1 database; do not leave a mixed
   version running against the upgraded schema.

## Status

Auth, module registry, all six modules (Tasks, Lists, Meal Plan, Calendar,
Dashboard, Admin), multi-tenant clans, temporary-password signup with
first-login activation and onboarding, Stripe billing, the operator console with
audited impersonation, tenant-scoped
realtime/uploads, and per-device wall-display pairing/revocation are
implemented. Realtime uses WebSocket on the same process with a short-polling
fallback. See `docs/spec.md` for requirements.
