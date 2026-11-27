# Design

## Context

See `proposal.md` for motivation. The relevant current constraints are:

- One SQLite-compatible core runs in two hosts: better-sqlite3 in the Node container and D1 in the Worker. `server/src/schema.ts` is the source of truth, Drizzle SQL is generated, and `server/src/db/d1-schema.ts` is regenerated manually (`server/package.json:11-12`).
- Auth is a stateless signed cookie carrying only `userId` (`server/src/web/session.ts:6`), and `authenticated()` loads the user by id with no tenant context (`server/src/web/helpers.ts:62-72`).
- No table has a tenant key. Global uniqueness exists on `settings.key`, `modules.name`, `member_roles.name`, `task_categories.name`, `meal_plan(date, meal_slot)`, `task_occurrences(task_id, occurrence_date)`, `role_modules(role_id, name)`, `user_modules(user_id, name)`, `task_assignees(task_id, user_id)`, and `calendar_cache(connection_id, event_id)`.
- Boot and module helpers rebuild some tables and indexes outside Drizzle, so they can undo schema changes if not updated together.
- Realtime is a global in-memory change ring polled at `/api/changes` (`server/src/core/changes.ts`); WebSocket broadcasting currently reaches every socket.
- Jobs run once against a single global database connection (`server/src/modules/registry.js:65-88`, `server/src/worker.ts:296-299`).
- The client has no router and keeps the single session user in local state (`client/src/App.jsx:17-19`).
- Wall displays are ordinary users with `is_kiosk` and a generic "wall" account type in admin member management; there is no device identity, pairing token, or way to revoke a display session short of deleting or editing the user.

## Goals / Non-Goals

**Goals:**

- Make cross-clan data access impossible by construction, not only by convention.
- Keep the existing `/api/*` route prefix and module structure; tenancy comes from validated session context.
- Preserve existing single-household installs through an automatic, repeatable migration.
- Provide a billing and support foundation that can be operated without database surgery.
- Keep Node/SQLite and Worker/D1 behavior equivalent.

**Non-Goals:**

- Users belonging to multiple clans, clan switching within one session, or shared identities across clans.
- Per-clan subdomains or custom domains; slug paths are sufficient.
- Moving to a non-SQLite database, a queue service, or a separate billing microservice.
- Full tax remittance automation; Stripe configuration remains operator-controlled.
- Retroactive repricing of existing clans when the global default changes.
- Changing kiosk capabilities, member switching, or dashboard/module behavior; pairing only changes how a wall display is provisioned and revoked.

## Decisions

### 1. Tenant boundary: `clans` plus `users.clan_id`

A user belongs to exactly one clan. No `clan_members` join table is introduced.

**Rationale:** the confirmed product model is one clan per user; this keeps authorization simple and avoids per-membership role/admin resolution. A global billing identity still exists separately to prevent trial abuse.

**Alternative considered:** global users with `clan_members(clan_id, user_id, role_id, is_admin, ...)`. Rejected because it adds substantial auth/UI complexity without a current requirement.

### 2. Tenant resolution: slug in URL, tenant in session

Public entry points use `/c/:slug/signup`, `/c/:slug/login`, `/c/:slug/invite/:token`, `/c/:slug/kiosk`, and `/c/:slug/*` after login. Slug resolution happens once at signup/login, then the signed cookie contains `{userId, clanId, exp}`.

`authenticated()` MUST verify that the loaded user's `clan_id` equals `session.clanId`. `/api/*` routes stay unprefixed and read `c.get("clanId")`. A URL slug that does not match the session is rejected or redirected; it never overrides the cookie.

**Rationale:** shareable invite/kiosk links, no reliance on a global username or email, and no extra header on every API call. It also fits the fixed Worker domains in `server/wrangler.toml` better than subdomains.

**Alternatives considered:** global email login (conflicts with kid-friendly name logins), header-only tenant selection (weak default without a server-side binding), subdomains (DNS/TLS/custom-domain overhead).

### 3. Scoped data access is defense in depth

Every tenant-owned table gains `clan_id`. Composite primary/unique keys and indexes are rebuilt so globally unique names and slots become tenant-local. Queries MUST include `clan_id` even when a child row is addressed by its own id; parent-row joins alone are not sufficient.

Core functions receive an explicit scope `{ db, clanId, user }` rather than reaching for the global `containerDb`. Route adapters and Worker bindings both create that scope from validated session context.

**Rationale:** many mutations are by child id (`task id`, list item id, calendar connection id), so a missed parent join would leak across clans. Composite constraints also prevent accidental collisions such as two clans both wanting a role named `Parent` or a meal slot on the same date.

**Alternative considered:** application-only filtering without column changes. Rejected because it gives no protection against a single missed query and cannot represent duplicate tenant-local keys.

### 4. Migration: backfill first, rebuild constraints, verify on both engines

The migration creates `clans`, inserts the configured default clan (`CLAN_SLUG`/`CLAN_NAME`, otherwise `default`), adds `clan_id` to all existing rows, then rebuilds tables whose primary/unique structure must include the tenant key. Existing Drizzle/module helpers that rebuild `tasks`, `task_occurrences`, `list_items`, and `holidays` are updated to preserve `clan_id`.

The holidays work currently present as uncommitted `0007`/`0008` lands first or is folded into this migration. `npm run db:gen-schema` is rerun after the Drizzle custom migration. A test asserts the embedded D1 schema matches the sorted generated SQL.

**Rationale:** SQLite cannot simply alter primary keys or unique indexes, and the boot-time module helpers will silently drop new columns if left unchanged. D1 applies the embedded schema on every isolate boot, so every statement must be re-run-safe.

**Alternatives considered:** fresh-install-only (loses data), requiring an operator setup wizard before boot (blocks upgrades), or relying on `wrangler d1 migrations apply` (not how this deployment works today).

Migration is a maintenance-window operation for release compatibility: restore-from-backout is the rollback, not a mixed-version schema.

### 5. Operational status and billing status are separate

`clans.operational_status` is `active | suspended | disabled`. `clans.billing_status` is Stripe-derived: `trialing | active | past_due | canceled`.

- `suspended` and trial expiry share one read-only gate: reads and exports work; writes and tenant-affecting jobs are blocked; an upgrade/reinstatement banner is shown.
- `disabled` blocks authentication and API access entirely but retains data.
- Billing status never implicitly changes operational status except through the explicit trial-expiry transition.

**Rationale:** conflating them makes dunning, support holds, and refunds impossible to represent correctly.

### 6. Pricing and Stripe integration

A single pricing configuration stores the default monthly/yearly amounts and currency. Each clan stores its effective price snapshot at signup; instance operators can override it. Changing the default affects future clans only.

Stripe Checkout handles subscribe/upgrade/cancel with monthly and yearly prices from environment configuration. A public webhook route verifies Stripe signatures, records processed event ids for idempotency, and stores customer/subscription ids and billing status on the clan. The billing portal handles self-service card/plan changes; operators get refund/cancel/reconcile actions.

**Rationale:** Stripe and D1 cannot share a transaction. Event-id deduplication plus a reconciliation action avoids double-processing retries and drift.

**Alternatives considered:** merchant-of-record providers (less integration work but different APIs/tax model), manual invoicing (too much operational work for self-service signup).

### 7. Trial abuse controls

Signup requires email verification and creates a global `billing_identities` record keyed by normalized billing email, with one trial per email. Signup and verification endpoints are rate-limited and accept a captcha token in hosted deployments. No card is required; at trial end the read-only gate applies.

**Rationale:** one clan per user is not enough to stop repeat free trials with new local users; the trial limit must attach to a global identity outside clan data.

### 8. Two administrative roles with shared audit log

`clan_admin` remains a flag on the user row (`users.is_admin`) and keeps all existing member/role/module/settings/calendar powers inside its clan. Password reset, unlock, role change, admin-flag change, member deletion, and per-member module overrides are already implemented and are reused with tenant scoping.

`instance_operator` is a separate account type, bootstrapped by an env secret and stored as a hashed credential in an operator table so multiple operators can be added and actions attributed. Operators manage all clans, default/override pricing, statuses, quotas, billing support, impersonation, export/delete, and support notes.

All sensitive actions write an audit entry containing actor type/id, action, target clan/user, timestamp, and reason where applicable. Operator impersonation is short-lived, read-only by default, and visibly banner-marked.

**Rationale:** a clan admin cannot manage a different clan under the one-clan-per-user model, and reusing `users.is_admin` for operators would blur authorization and audit attribution.

**Alternatives considered:** env-only shared operator secret (simpler but no attribution or multiple operators), public self-service only (no support path), or letting clan admins set their own status/pricing (weak isolation and confusing billing).

### 9. Realtime, jobs, and storage follow the same scope

Change-log entries carry `clanId`; `/api/changes` filters by session clan, and the browser cursor is scoped per session. WebSocket rooms, if retained, are authenticated and keyed by clan; the poll path remains the portable fallback.

Module jobs and the Worker cron iterate clans and pass each scope explicitly. Calendar sync duplication already present in the Worker cron is fixed while this loop is introduced.

Upload keys are prefixed `clan/<clanId>/...` in both filesystem and R2 adapters, and upload-serving routes apply the same session validation as API routes.

### 10. Wall displays use device pairing, not shared login credentials

Admin > Wall displays creates a hidden kiosk user and a `kiosk_devices` row scoped to the clan. The device row stores `user_id`, `label`, `status` (`pending`, `paired`, `revoked`), a hash of the current pairing token, expiry, paired/revoked timestamps, and `last_seen_at`. The hidden user exists only to preserve the existing `users.is_kiosk`, capability, and `KioskShell` behavior; no password is displayed or usable for normal login.

The QR encodes the full one-time URL `/c/:slug/kiosk/pair?token=...`, and the same URL is displayed as text. A short fallback code at `/c/:slug/kiosk/pair` is another presentation of the same single-use credential. Tokens are hashed at rest, expire in about ten minutes, are accepted once, and verification is rate-limited. Regeneration rotates the credential without unpairing an already-paired device.

Successful pairing validates slug, clan, token hash, expiry, and clan status, then writes `status: paired` and issues a session containing `{userId, clanId, kioskDeviceId, exp}`. Every authenticated kiosk request validates that the device is still `paired` and updates `last_seen_at`; revocation marks the row `revoked` and causes the next kiosk API request to return `401`, after which the tablet shows an unpaired screen. Ordinary user sessions are unaffected, and a revoked device needs a regenerated link or code before it can pair again.

Wall displays are managed in their own admin section rather than as a generic "wall" account type, and are hidden from member pickers and the kiosk member sidebar. Pairing and revocation are blocked for suspended or disabled clans and are written to the audit log with actor, target device, and reason where applicable.

**Rationale:** scanning a QR or entering a short code is realistic on a TV/tablet setup, while typing a shared password on a remote is not. A separate device record gives remote logout and last-seen status without rewriting kiosk state or permissions. Keeping the hidden user preserves current `KioskShell`, `/me`, capability, and module behavior.

**Alternatives considered:** device-initiated pairing where the tablet displays a code for admin approval is safer against leaked screenshots but adds more steps; shared kiosk passwords and raw stored tokens were rejected because they cannot be revoked cleanly and create unnecessary credential exposure. The QR renderer library remains an implementation choice, but rendering must stay local to the client admin UI without a new backend service.

## Risks / Trade-offs

- [A missed query omits `clan_id`] → Scope object required by core APIs, dual-engine cross-tenant tests, and review checklist for every route.
- [SQLite table rebuild drops new columns] → Update all module rebuild helpers; add migration re-run and schema-presence tests.
- [Stale embedded D1 schema] → Generate `d1-schema.ts` in the same commit and add an equality test.
- [Stripe/D1 non-atomicity] → Event-id dedupe, idempotent handlers, and an operator reconciliation action.
- [No-card trial abuse] → Email verification, one trial per billing email, rate limits/captcha, quotas, and usage monitoring.
- [Read-only bypass through background jobs] → Job runner checks operational status per clan before invoking any tenant job.
- [Session cookie binds one clan per browser] → Explicitly document log out/log in for another clan; kiosk devices are booked to `/c/:slug/kiosk`.
- [Operator impersonation abuse] → Short expiry, read-only default, visible banner, and mandatory audit entry.
- [Pairing credential leaked in a screenshot or chat] → Hash tokens at rest, ~10-minute expiry, single use, clan-scoped validation, rate-limited manual entry, and regenerate/revoke actions.
- [Revoked device keeps working from its stateless cookie] → Include `kioskDeviceId` in the session and validate device status on every authenticated kiosk request.
- [QR dependency or format mismatch breaks setup] → Render locally in the admin UI, display the URL as text, and accept the short code as a manual fallback.
- [Migration rollback is not mixed-version safe] → Maintenance window, verified backup, and rehearsal on a copy of production data.

## Migration Plan

1. Land or fold in the uncommitted holidays migrations (`0007`, `0008`).
2. Take a checkpointed SQLite backup and a D1 export; rehearse on a copy.
3. Add `clans`, insert the default clan, add/backfill `clan_id` on all tenant tables, and create `kiosk_devices` with no rows for existing installs.
4. Rebuild tenant-scoped primary/unique keys and indexes; update module table helpers.
5. Regenerate Drizzle artifacts and `d1-schema.ts`; add `clans` to test table inventories.
6. Deploy server code with session/clan validation, scoped cores, status gates, jobs, realtime, storage prefixes, and kiosk pairing/revocation routes.
7. Run dual-backend parity and cross-tenant isolation tests before enabling public signup.
8. Enable signup/Stripe webhooks, verify a trial signup end to end, then open self-service access.

## Open Questions

- Exact quota defaults for members, calendars, and upload bytes; proposed conservative defaults with operator overrides.
- Deletion grace period for disabled/canceled clans; proposed 30 days with two warning emails.
- Which hosted domain and captcha provider to use for signup; does not affect the data model or task breakdown.
- Exact QR renderer library for the admin UI; any local SVG/data-URL renderer satisfies the pairing flow.
