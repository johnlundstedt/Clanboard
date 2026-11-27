# Proposal

## Why

Clanboard currently assumes one household per deployment: `docs/spec.md:83` explicitly excludes multi-tenancy, there is no tenant key in any table, and login resolves users by global name. To offer the app as a hosted service with a 30-day trial and paid plans, a single instance must safely support many independent clans with isolated data, per-clan administration, and subscription lifecycle management.

This change establishes tenant isolation and the commercial/admin foundation needed before any paid self-service rollout.

## What Changes

- Add a durable `clans` boundary and assign every existing domain row to a default clan on upgrade; existing installs keep their data, users, and passwords.
- Scope all domain tables, queries, background jobs, realtime change events, and uploads by clan. The signed session carries `{userId, clanId}`; every request validates the user belongs to the session clan.
- Introduce slug-addressed public signup and login at `/c/:slug/*`. One user belongs to exactly one clan.
- Add email-verified, no-card 30-day trials, limited to one trial per billing email, with read-only access plus an upgrade banner after expiry.
- Integrate Stripe for monthly/yearly subscriptions, per-clan price overrides, a global default price for new clans, customer portal, webhooks, refunds, and reconciliation.
- Separate operational status (`active`, `suspended`, `disabled`) from billing status (`trialing`, `active`, `past_due`, `canceled`). Suspension and trial expiry share the read-only gate; disabled blocks authentication while retaining data.
- Add two distinct administrative roles: instance operator and clan admin. Clan admins retain member, role, password-reset, unlock, and module-override controls inside their clan. Instance operators manage all clans, default and overridden pricing, statuses, quotas, billing support, impersonation, export/delete, and support notes.
- Replace ad hoc wall-display accounts with device-based kiosk registration: an admin adds a display, receives a one-time QR URL and fallback code, and can revoke the display to invalidate its session until it is paired again.
- Add audit logging for sensitive administrative actions in both roles.
- Add a client router for clan-scoped login/signup/invite/billing/admin URLs, plus operator and clan-admin management screens.
- Add dual SQLite/D1 isolation, migration idempotency, and generated-schema parity tests.
- **BREAKING**: direct database consumers and any code that assumes globally unique role/category/settings keys or a single household must move to tenant-scoped equivalents. Existing HTTP API paths remain under `/api/*`, but their authorization context changes.

## Capabilities

### New Capabilities

- `clan-tenancy`: tenant identity, `/c/:slug/*` resolution, session scoping, data-isolation rules, uploads, realtime, and jobs.
- `self-service-signup`: public clan creation, email verification, one trial per billing email, and the first clan admin.
- `stripe-billing`: default pricing, per-clan price overrides, checkout, portal, webhooks, invoices, refunds, and billing state.
- `clan-status`: operational status transitions, read-only suspension/expiry behavior, disabled access, and data retention.
- `administration`: instance operator and clan admin roles, member/role/password administration, quotas, impersonation, export/delete, support notes, and audit logs.
- `kiosk-device-pairing`: admin-created wall displays, one-time QR/code pairing, device-bound sessions, re-pairing, revocation, and unpaired-screen behavior.
- `tenant-migration`: automatic backfill of an existing single-household database into the first tenant-scoped clan, including constraint rebuilds and rollback-safe upgrade behavior.

### Modified Capabilities

None. The project has no active specs today.

## Impact

- Server: `server/src/schema.ts`, Drizzle migrations, embedded `d1-schema.ts`, `core/auth.ts`, `web/session.ts`, `web/helpers.ts`, module registry, all six module cores/routes, storage, realtime, cron/jobs, kiosk pairing routes, admin core and routes.
- Client: `client/src/main.jsx`, `App.jsx`, `api.js`, `realtime.js`, admin screens, new signup/billing/operator/wall-display screens, PWA navigation config.
- New dependencies: Stripe SDK or direct Stripe HTTP integration, a QR renderer for pairing links; an email verification/delivery path already partly exists via Resend.
- New secrets/config: `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY`, optional `CLAN_SLUG`/`CLAN_NAME`, trial length, and quota defaults.
- Docs/deployment: `README.md`, `docs/spec.md` (multi-tenancy is currently out of scope), Docker startup/migration flow, Cloudflare Worker secrets and webhook route.
- Existing uncommitted holidays work (`0007`/`0008`) must land first or be included in the tenant migration because its table helpers will need updating.
