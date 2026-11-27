# Tasks

## 1. Release baseline and setup

- [x] 1.1 Land or reconcile the uncommitted holidays migrations `0007`/`0008` and their module helpers; verify `openspec validate --strict multi-tenant-clans` and the existing server test suite pass on a clean tree.
- [x] 1.2 Fix the container startup path and TS runtime in `Dockerfile`/`server/package.json`; verify `docker build` starts the server and serves `/api/modules`.
- [x] 1.3 Add configuration for `CLAN_SLUG`, `CLAN_NAME`, Stripe secrets/price ids, trial days, and quota defaults to both deployment paths; verify README and `.env`/secret documentation match the code.
- [x] 1.4 Add a documented pre-migration backup/rehearsal step for SQLite and D1; verify the instructions can be followed against a copied database.

## 2. Tenant schema and migration

- [x] 2.1 Add `clans`, `billing_identities`, `instance_operators`, `audit_entries`, `kiosk_devices`, and pricing configuration tables to `server/src/schema.ts`; verify Drizzle generates the expected SQL and snapshots.
- [x] 2.2 Add `clan_id` plus tenant-scoped uniqueness/indexes to every existing domain table; verify the generated DDL includes composite keys for settings, modules, roles, grants, user overrides, categories, assignees, occurrences, meal slots, and calendar cache.
- [x] 2.3 Write the custom tenant migration that creates and backfills the default clan before tightening constraints; verify reapplying it twice leaves one default clan and unchanged rows on SQLite and D1.
- [x] 2.4 Update module boot helpers that rebuild `tasks`, `task_occurrences`, `list_items`, `holidays`, and related indexes so they preserve tenant columns and constraints; verify boot against a legacy database keeps `clan_id` intact.
- [x] 2.5 Regenerate `server/src/db/d1-schema.ts` and add a test asserting it equals the sorted generated migration SQL; verify the test fails when the artifact is stale.
- [x] 2.6 Add dual-backend tests for tenant-local duplicate names/slots, cross-tenant foreign ids, migration idempotency, and failed-migration startup behavior; verify all tests pass on better-sqlite3 and Miniflare D1.

## 3. Session, slug resolution, and request scope

- [x] 3.1 Extend the signed session to carry `clanId` and validate session user/clan agreement on every authenticated request; verify a forged or mismatched clan is rejected.
- [x] 3.2 Resolve `/c/:slug/*` to a clan on the server for both Node and Worker entry points; verify unknown slugs return not found and login is scoped to the resolved clan.
- [x] 3.3 Introduce a validated `{ db, clanId, user }` request scope and pass it through module routers; verify no module adapter reaches directly for the global database.
- [x] 3.4 Map `family_name` and other household-level settings to clan-owned values; verify two clans can have different names, weather settings, module toggles, and holiday settings.
- [x] 3.5 Add server-side slug validation and immutability rules; verify invalid, reserved, or duplicate slugs are rejected and display names can change without breaking URLs.

## 4. Domain scoping

- [x] 4.1 Scope task cores and routes by `clanId`, including assignees, occurrences, categories, recurring materialization, and dashboard queries; verify cross-clan task ids behave as missing on both backends.
- [x] 4.2 Scope lists and meal plan cores and routes by `clanId`; verify two clans can use the same meal date/slot and list operations cannot touch foreign rows.
- [x] 4.3 Scope calendar connections, cache, sync, and dashboard aggregation by `clanId`; verify a connection in one clan never populates or appears in another.
- [x] 4.4 Scope members, roles, capabilities, module overrides, admin settings, and holidays by `clanId`; verify role names and settings can repeat across clans without collision.
- [x] 4.5 Add a shared cross-tenant isolation test matrix covering reads, writes, deletes, and id-based lookups for every domain module; verify it passes on SQLite and D1.

## 5. Status and read-only enforcement

- [x] 5.1 Add `operational_status`, `billing_status`, status reason, and timestamps to clans; verify each new clan starts with the expected values.
- [x] 5.2 Add a central read-only gate for suspended clans and expired trials; verify reads/exports succeed while domain writes are rejected with a clear error.
- [x] 5.3 Add disabled behavior that denies login and API access while retaining data; verify an existing session stops working when its clan is disabled and works again after reactivation.
- [x] 5.4 Make module jobs and the Worker cron iterate clans, honor operational status, and sync each calendar once; verify the existing duplicate Worker calendar sync is gone.
- [x] 5.5 Add status and expiry UI notices for clan members; verify suspended and trial-expired users see the correct banner and upgrade path.

## 6. Signup, verification, and invitations

- [x] 6.1 Add public clan signup that atomically creates the clan, billing identity, and first admin; verify a partial clan is never left after any failure.
- [x] 6.2 Add email verification token issue/verify/resend behavior; verify unverified clans are limited and the trial starts only after verification.
- [x] 6.3 Enforce one trial per normalized billing email; verify a repeat email cannot start a second trial and is offered checkout instead.
- [x] 6.4 Add signup/verification rate limiting and configurable captcha validation; verify excessive attempts and missing captcha tokens are rejected.
- [x] 6.5 Add clan-scoped invite creation and acceptance; verify tokens are single-use, scoped to one clan, and rejected after expiry or reuse.
- [x] 6.6 Add signup/invite/verification screens and deep links; verify a new owner can sign up, verify email, and land in their clan on both browser and PWA entry paths.

## 7. Stripe billing

- [x] 7.1 Add pricing configuration and effective price snapshots to clans; verify new clans use defaults, operator changes affect only future clans, and overrides affect only the selected clan.
- [x] 7.2 Add Stripe Checkout and billing portal entry points for monthly/yearly plans; verify a clan admin can start, change, and cancel a subscription without exposing secret keys.
- [x] 7.3 Add a signature-verified Stripe webhook with provider event deduplication; verify duplicate/retried events cause no duplicate state changes or audit entries.
- [x] 7.4 Map provider outcomes to billing statuses and trial expiry; verify failed, recovered, canceled, and trialing states drive the correct UI and read-only behavior.
- [x] 7.5 Add operator refund, cancel, and reconcile actions; verify stored billing state can be forced to match the provider and each action is audited.
- [x] 7.6 Add billing screens for clan admins and operators; verify plan, price, status, and invoices are displayed without provider secret material.

## 8. Administration

- [x] 8.1 Add instance operator accounts bootstrapped from a secret and a separate authorization guard; verify a clan admin cannot access operator routes or be escalated by a role change.
- [x] 8.2 Add operator clan search/inspection with owner, plan, status, usage, and support notes; verify filters and detail views work across multiple clans.
- [x] 8.3 Add operator pricing, status, and quota override controls; verify each change affects only the target clan and writes an audit entry with actor, reason, and old/new values.
- [x] 8.4 Reuse and tenant-scope clan-admin member management, including role, admin flag, login toggle, module overrides, and deletion; verify foreign member ids are not found and wall displays are managed only through the device flow.
- [x] 8.5 Harden password reset and unlock so temporary credentials are emailed only, forced-change is set, lockout clears, and no temporary password appears in responses or logs; verify each success and failure path.
- [x] 8.6 Add short-lived, read-only, banner-marked operator impersonation; verify expiry ends support access and every impersonation is audited.
- [x] 8.7 Add clan self-export and operator export/anonymize/delete with a configurable grace period and audited override; verify deletion before grace is rejected unless explicitly overridden.
- [x] 8.8 Add ownership transfer and last-admin protection; verify transfer stays inside one clan and the last admin cannot be demoted or removed.
- [x] 8.9 Add clan-local and instance-wide audit views; verify clan admins see only their clan's entries while operators see all entries.

## 9. Realtime, storage, and client

- [x] 9.1 Add `clanId` to change entries and filter `/api/changes` by session clan; verify a client cursor is not advanced by another clan's changes.
- [x] 9.2 Authenticate and clan-scope WebSocket rooms if WebSockets remain enabled; verify sockets receive only their clan's table events.
- [x] 9.3 Prefix filesystem and R2 upload keys with the owning clan and deny cross-clan retrieval; verify uploads work in both deployments and foreign file access fails.
- [x] 9.4 Add a client router for `/c/:slug/*` signup, login, invite, kiosk, billing, and admin screens; verify deep links and PWA fallback work after a production build.
- [x] 9.5 Change the client session model and API wrapper so tenant context comes from the session; verify no API call sends or trusts a client-supplied clan id.
- [x] 9.6 Add clan switcher-free navigation: re-login to change clan, active clan display, and upgrade/status banners; verify stale module, admin, kiosk, and realtime state clears after session changes.
- [x] 9.7 Add client tests for login/signup routing, session-scoped API calls, status banners, and cross-clan URL rejection; verify the client test command passes.

## 10. Kiosk device pairing

- [x] 10.1 Add `kiosk_devices` to `server/src/schema.ts`, generated migrations, and both deployment schemas; verify it is clan-scoped and passes D1 parity.
- [x] 10.2 Add admin-only routes to create, rename, list, regenerate credentials for, and revoke devices; verify foreign clan ids are not found and all actions are audited.
- [x] 10.3 Add hashed single-use pairing tokens with a short TTL, equivalent QR URL/manual code validation, and rate-limited verification; verify expired, reused, and cross-clan credentials are rejected.
- [x] 10.4 Extend the signed session with `kioskDeviceId` for kiosk sessions only and validate device status on every authenticated kiosk request; verify revoked devices get `401` and ordinary sessions stay valid.
- [x] 10.5 Add `/c/:slug/kiosk/pair` client handling for QR URL tokens and manual codes; verify success, expiry, reuse, wrong-clan, and suspended-clan cases redirect correctly.
- [x] 10.6 Add Admin > Wall displays UI with locally rendered QR, visible URL/code, label, status, last-seen, rename, regenerate, and revoke; verify no pairing secret is logged and no backend QR service is introduced.
- [x] 10.7 Replace generic wall-account creation with the device flow and hide kiosk users from member pickers and the kiosk sidebar; verify real member switching and current kiosk capabilities are unchanged.
- [x] 10.8 Add kiosk `401` handling that shows the unpaired screen and stops stale polling, and update `last_seen_at` on authenticated kiosk requests; verify revocation is seen and re-pairing clears it.
- [x] 10.9 Add SQLite and D1 tests for pairing, regeneration, revocation, session rejection, status gating, and audit entries; verify server tests/typecheck and client build pass.

## 11. Documentation and integration verification

- [x] 11.1 Update `docs/spec.md` to remove single-household and no-multi-tenancy assumptions; verify the document matches the implemented capabilities.
- [x] 11.2 Update `README.md` with tenant URLs, signup/billing flow, operator setup, wall-display pairing/revocation, backup/migration steps, and the one-session-per-clan limitation; verify commands and env vars match the code.
- [x] 11.3 Run a full two-clan end-to-end scenario on SQLite: signup, verification, two admins with duplicate names/roles, writes, jobs, realtime, billing sandbox checkout, wall-display add/pair/revoke, suspension, read-only, and reactivation; verify no cross-clan data appears.
- [x] 11.4 Run the same two-clan scenario against D1/Miniflare and the Worker entry; verify parity with SQLite and no generated-schema drift.
- [x] 11.5 Run `openspec validate --strict multi-tenant-clans`, server lint/typecheck/tests, client build/tests, and Docker build; verify all commands pass.

## Workflow follow-up

- Archive the change after review and deployment rehearsal are complete.
- Verify the archived specs and main spec inventory after archive.
