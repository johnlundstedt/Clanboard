# Tasks

## 1. Schema and migration

- [x] 1.1 Add `clans.onboarding_completed_at` to Drizzle schema, SQLite migration SQL, D1 embedded schema, and generated snapshots; verify `npm test -- tenant.schema.test.ts db.parity.test.ts` passes with no drift.
- [x] 1.2 Remove `billing_identities.verification_token_hash` and `verification_expires_at` from all schema artifacts; verify generated D1 schema matches SQLite migrations.
- [x] 1.3 Add a deploy migration that marks every pre-existing clan onboarding-complete, auto-verifies pending billing identities, preserves existing trial dates, and seeds missing trial dates from deployment time plus configured `trial_days`.
- [x] 1.4 Add migration tests for pending, already-verified, already-trialed, and multiple-clan databases; verify replaying the migration is idempotent.

## 2. Signup and activation

- [x] 2.1 Remove password from `SignupInput`, client signup payload, and signup validation; verify signup tests reject missing email fields only and no longer reference a password field.
- [x] 2.2 Run rate limit, captcha, email-configuration, trial eligibility, and owner-email checks before any signup writes; verify an unavailable email sender creates no clan, billing identity, or user.
- [x] 2.3 Generate a temporary owner password during signup, hash it on the owner row, send welcome and temporary-password emails, and do not set a session; verify signup tests assert no session cookie and mock both emails.
- [x] 2.4 Ensure new clans get default modules and seeded family roles before onboarding; verify signup tests can resolve `Parent`, `Older Kids`, and `Younger Kids` immediately.
- [x] 2.5 Remove `issueVerification`, `verifyEmail`, `/api/auth/signup/resend`, `/api/auth/signup/verify`, and verification token handling; verify route inventory tests no longer expose those paths.
- [x] 2.6 Activate an unverified owner on first successful login by setting verification and trial fields and `billing_status`; verify login tests cover first login, already-active login, wrong password, and failed activation without a session.

## 3. Onboarding state and batch API

- [x] 3.1 Add `onboarding_required` to `/me` for the current owner only when `onboarding_completed_at` is null; verify auth/me tests cover owner, non-owner admin, member, kiosk, and impersonation sessions.
- [x] 3.2 Add `POST /api/onboarding/complete` accepting member rows plus `wall_display: { label } | null`; verify route tests reject non-owners and already-completed clans.
- [x] 3.3 Validate the full member batch server-side: name moderation, birthday format, seeded role name, login toggle, email format/config/uniqueness, and duplicate owner email rejection; verify invalid batches create nothing and return per-row errors.
- [x] 3.4 Insert all non-owner members in one transaction or D1 batch with `is_admin: false`, login flags, hashed generated passwords, and forced password change for login-enabled rows; verify SQLite and D1 parity tests cover success and rollback.
- [x] 3.5 Send welcome/temporary-password emails only after commit, report per-recipient delivery failures, and write `onboarding_completed_at`; verify failed delivery still completes onboarding and never returns passwords.
- [x] 3.6 Create the optional wall display through the existing kiosk core after member commit, returning QR/URL/fallback credential and honoring clan status rules; verify onboarding device tests cover create, skip, and restricted clan behavior.

## 4. Client flow

- [x] 4.1 Add `/onboarding` to the client router and route checks; verify `client/scripts/check-routes.mjs` and API session checks pass with the new path.
- [x] 4.2 Replace the signup password field with a check-email result state after submit; verify client tests and production build pass.
- [x] 4.3 Render the wizard after `must_change_password` when `/me` reports `onboarding_required`; verify forced-password and reload handoffs land correctly.
- [x] 4.4 Build the member step with a locked owner row, add/remove additional rows, seeded role select, login toggle/email, and optional birthday; verify invalid rows block Finish with inline errors.
- [x] 4.5 Build the wall-display step with create/skip actions and present the returned QR, pairing URL, and fallback code inline; verify skip and create both navigate back to the normal app.
- [x] 4.6 Show delivery-failure results and Admin resend/reset guidance after completion; verify client tests cover zero, partial, and total email failures.

## 5. Cleanup and documentation

- [x] 5.1 Remove verification link copy from signup, status banners, README, and durable specs; verify no public verification route or screen remains.
- [x] 5.2 Update README development setup to note that signup requires configured email delivery and to describe first-login trial activation and onboarding.
- [x] 5.3 Update `self-service-signup`, `administration`, `clan-status`, and `kiosk-device-pairing` delta specs to match the implemented behavior; verify `openspec validate clan-onboarding-wizard --strict` passes.

## 6. Full verification

- [x] 6.1 Run server typecheck and targeted signup, login, auth/me, onboarding, kiosk, schema, migration, and route tests on SQLite and D1 backends.
- [x] 6.2 Run client tests and production build; verify route, signup, forced-password, wizard, and session assertions pass.
- [x] 6.3 Run a fresh-install smoke test: signup, mailed password, first login, trial activation, password change, wizard, member batch, optional wall display, completion, and normal app load.
- [x] 6.4 Run an upgrade smoke test with pending and already-verified clans; verify pending clans become writable with fresh trials, existing trials are unchanged, and no legacy clan sees the wizard.
