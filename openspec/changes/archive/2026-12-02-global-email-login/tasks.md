# Tasks

## 1. Identity schema and migration foundation

- [x] 1.1 Replace `CLAN_SLUG` bootstrap config with `ADMIN_EMAIL` and remove slug from default clan bootstrap SQL; verify config tests cover default and configured owner email values.
- [x] 1.2 Remove `clans.slug` and its unique index from Drizzle schema/migrations, tenant bootstrap SQL, and regenerated D1 schema; verify `npm test -- tenant.schema.test.ts db.parity.test.ts` passes with no slug column.
- [x] 1.3 Add normalized non-null uniqueness for `users.email` in SQLite and D1; verify migration tests reject duplicate normalized emails and allow multiple null emails.
- [x] 1.4 Implement migration preflight, owner-email backfill, and disable-until-assigned behavior while preserving passwords and roles; verify migration tests cover repeat runs, ambiguity, duplicates, and no synthetic emails.
- [x] 1.5 Update configuration and first-run documentation for `ADMIN_EMAIL` and slug removal; verify README no longer documents `CLAN_SLUG` or a default clan slug.

## 2. Email/password authentication

- [x] 2.1 Change credential verification to select by normalized email and require `login_enabled`, email, and password; verify `login.core.test.ts` covers success, unknown email, disabled login, lockout, and unchanged display-name behavior.
- [x] 2.2 Change forgot-password lookup to use email only and keep uniform responses; verify reset and unlock tests cover login-capable accounts and reject no-email accounts.
- [x] 2.3 Change `/api/auth/login` and `/api/auth/forgot-password` to accept `email` instead of `name` or `slug`; verify auth route tests pass with the new payloads.
- [x] 2.4 Update the client login form and API wrappers to submit email/password and slugless forgot-password requests; verify client tests and route checks pass.

## 3. Slugless signup

- [x] 3.1 Remove slug validation and input from server signup, require a globally unique owner email, and redesign D1 batch insertion without slug lookup; verify `signup.test.ts` covers successful signup, duplicate email, rollback, and verified-pending billing state.
- [x] 3.2 Remove the slug field from the signup screen and submit only clan name, display name, billing email, and password; verify client tests and build pass.
- [x] 3.3 Remove `/api/auth/validate-slug` and all slug validation API surface; verify route inventory tests no longer reference slug validation.

## 4. Slugless routing and sessions

- [x] 4.1 Remove `/c/:slug` routes from Express, Worker routing, landing resolution, and wrangler route config; verify server route tests return 404 for legacy clan URLs.
- [x] 4.2 Replace the client router, session helpers, and app navigation with slugless paths for app, login, signup, billing, operator impersonation, and kiosk; verify `client/scripts/check-routes.mjs` and API session checks pass.
- [x] 4.3 Remove `clan_slug` from `/me` and client session state; verify auth/me and session tests show tenant context from `clan_id` only.
- [x] 4.4 Generate Stripe success, cancel, and portal return URLs without a slug; verify billing and two-clan integration tests pass with session-bound return paths.
- [x] 4.5 Update the README URL table and local development instructions for slugless paths and 404 behavior; verify no documented `/c/:slug` route remains.

## 5. Token-derived invitations

- [x] 5.1 Resolve invitation clan from the token hash instead of a URL slug and reject used, expired, or already-registered emails; verify `invites.test.ts` covers valid acceptance, reuse, and cross-clan email rejection.
- [x] 5.2 Generate invitation URLs at `/invite?token=...` in emails and API responses; verify email and auth route tests assert the new URL shape.
- [x] 5.3 Update the client invite screen and API wrapper to omit slug and navigate sluglessly after acceptance; verify client build and route checks pass.

## 6. Token-derived kiosk pairing

- [x] 6.1 Resolve kiosk device and clan from the pairing token alone and enforce token uniqueness among active credentials; verify `kiosk-devices.test.ts` and pairing route tests cover valid, expired, reused, and invalid tokens without slug input.
- [x] 6.2 Generate QR text and fallback instructions at `/kiosk/pair?token=...` and redirect successful pairing to `/kiosk`; verify kiosk credential and admin wall-device tests assert the new URLs.
- [x] 6.3 Update kiosk pair, unpaired, and shell screens to remove slug display and navigation; verify client tests and build pass.

## 7. Admin, ownership, and operator surfaces

- [x] 7.1 Enforce globally unique normalized member emails on admin create/update with actionable conflicts; verify admin member tests cover duplicate rejection and non-login members without email.
- [x] 7.2 Keep ownership transfer billing-email updates separate from user login email; verify ownership and billing tests cover the divergence.
- [x] 7.3 Remove slug from admin clan responses, operator portfolio rows/search, impersonation results, and billing summaries; verify operator and admin API tests pass using owner email and clan name for search.
- [x] 7.4 Remove slug from audit metadata for new writes while preserving historical audit values; verify audit tests pass with the updated payloads.

## 8. Full verification

- [x] 8.1 Run server typecheck and all server tests on SQLite and D1 backends; verify no failures and no skipped identity, routing, signup, kiosk, billing, or migration cases.
- [x] 8.2 Run client tests and production build; verify no slug references remain in source routes or generated assets.
- [x] 8.3 Run schema drift and OpenSpec validation checks; verify generated-schema drift coverage in `tenant.schema.test.ts`, `npm run db:generate` reporting no changes, and `openspec validate global-email-login --strict` pass.
- [x] 8.4 Run a fresh-install smoke test with `ADMIN_EMAIL` and an upgrade smoke test with a legacy no-email admin; verify both boots expose 404 on legacy `/c/:slug` URLs and allow email login only where configured.
