# Design

## Context

Signup currently creates a clan, billing identity, and owner with a chosen password, then sends a verification link and opens a session. The trial starts only when that link is opened. The client blocks all authenticated UI behind the forced-password screen, and there is no onboarding state. Admin member creation already generates a temporary password, mails welcome/password messages, and forces a password change on first sign-in. Wall displays already have a dedicated device flow that returns a QR, URL, and fallback code.

## Goals / Non-Goals

**Goals:**

- Make possession of the mailed temporary password the proof that activates a new clan.
- Keep new clans read-only to domain writes until activation, but do not strand them behind a verification link.
- Collect the initial household in one first-login wizard and persist its completion.
- Reuse existing member, email, role, and kiosk-device rules instead of creating parallel models.
- Keep SQLite and D1 writes equivalent and transactional.
- Prevent duplicate identities and partial batches.

**Non-Goals:**

- Adding multi-clan membership, custom role creation, or inline admin promotion.
- Changing Stripe plans, checkout, pricing defaults, or billing webhooks.
- Changing operator authentication or portfolio tooling beyond status backfill.
- Adding a server-side TTS service, file uploads, or chat/invitation workflows.
- Keeping any public verification-link flow for newly created clans.

## Decisions

### Decision 1: Signup emails the initial password and does not sign in

Signup accepts `clan_name`, `billing_email`, and `admin_name`. Before any write, the server runs rate limiting, captcha validation, email-configuration validation, trial eligibility, and global email availability checks. It then generates a temporary password, creates the clan/billing identity/owner/default modules/default roles in one transaction or D1 batch, and sends the existing welcome and temporary-password emails. No session is created; the client shows a check-email state with a link to `/login`.

Alternative considered: keep the verification link alongside the mailed password. Rejected because the owner requirement is to remove verification entirely and use password retrieval as the activation signal.

### Decision 2: First successful login activates the clan

When the owner signs in with the generated temporary password, the server atomically marks the billing identity verified, clears any verification token fields, sets `trial_started_at`, sets `trial_ends_at` using configured `trial_days`, and ensures `billing_status` is `trialing`. The session is issued only after activation succeeds. The existing forced-password-change screen remains first in the authenticated UI; the wizard appears after it is cleared.

Alternative considered: start the trial during signup. Rejected because abandoned signups would consume trials and because the user chose first login as the activation event.

### Decision 3: Verification surface is removed, pending clans are migrated

Remove `issueVerification`, `verifyEmail`, `/api/auth/signup/resend`, `/api/auth/signup/verify`, the client verification query handling, the verification result screen, and the billing verification token columns. At deploy, every pre-existing unverified billing identity is marked verified; if trial dates are missing, they are set from deployment time so pending clans receive a fresh 30-day window. All pre-existing clans get a non-null `onboarding_completed_at` so legacy households are not prompted retroactively.

Alternative considered: leave pending clans read-only for operator repair. Rejected because removing verification would otherwise strand them.

### Decision 4: Onboarding completion is a persisted clan flag

Add `clans.onboarding_completed_at`. Add `onboarding_required` to `/me`, true only for the current clan owner when the flag is null and the user is not a kiosk/operator impersonation session. Add a client route `/onboarding` rendered after `must_change_password`. Both Finish and Skip call `POST /api/onboarding/complete`, which writes the timestamp. Reloading before completion resumes the wizard; reloading after completion returns to the normal app.

Alternative considered: infer onboarding from member or device counts. Rejected because an owner can legitimately skip both steps, and because heuristics would re-prompt after deletions.

### Decision 5: Owner is prefilled and locked

The client prefills the owner from `/me` with name and email displayed but not submitted as a new member. The server rejects any submitted member whose normalized email matches the owner or any existing login-capable user in the instance. The wizard cannot change the owner's identity, role, admin status, or password; those remain in Profile/Admin flows.

Alternative considered: let the wizard edit the owner account. Rejected because the owner already exists and the signup/forced-password steps already establish identity.

### Decision 6: Members are batched on Finish

The client collects additional member rows locally. `POST /api/onboarding/complete` validates all rows against the clan: name moderation, `YYYY-MM-DD` birthday or null, seeded role name, login toggle, email format/config/uniqueness, and non-login rows without usable credentials. All non-owner users are inserted in one transaction or D1 batch. Duplicate or invalid rows return per-row errors and create nothing.

Refactor `createMember` so insertion and email delivery are separable: onboarding uses the insertion path for the whole batch, then sends emails after commit. Existing single-member Admin creation keeps its current behavior.

Alternative considered: create each row immediately. Rejected because backtracking/retry could leave partial memberships and duplicate emails.

### Decision 7: Wizard roles are the seeded family roles

The wizard offers exactly `Parent`, `Older Kids`, and `Younger Kids`. Signup ensures the clan has the seeded roles before onboarding. The server resolves role names to `members_roles` rows in the current clan; unknown, renamed, custom, or `Kiosk` roles fail validation. Wizard-created members are always non-admin.

Alternative considered: expose all custom roles or an inline role editor. Rejected to keep the first-login flow short and avoid a second role-management model.

### Decision 8: Email failures do not roll back accounts

After the batch commits, the server sends welcome and temporary-password emails for login-enabled members. Failures are returned per recipient while the wizard is marked complete. The UI tells the owner which members need action and points to the existing Admin password reset and unlock controls. Temporary passwords are never returned in API responses or logged.

Alternative considered: roll back the batch if any email fails. Rejected because a transient mail outage would discard otherwise valid local writes and block onboarding.

### Decision 9: Wall-display step reuses kiosk devices

The optional final step calls the same core `createKioskDevice` path used by Admin, with a label and the current owner as actor. It presents the existing QR, pairing URL, and fallback code. `wall_display: null` means skipped; it still completes onboarding. Later management stays in Admin → Wall displays, with the same auditing and revocation rules.

Alternative considered: create a generic "wall" member in the wizard. Rejected by the existing device model and requirement that wall displays stay out of member lists.

## Risks / Trade-offs

- [Temporary passwords are delivered in email] → Existing forced password change applies to the owner and all wizard-created login members; no password appears in API responses or logs.
- [Email outage blocks signup] → Accepted per decision: fail early before writes; existing configured deployments are unaffected.
- [Email outage after member batch] → Accounts persist with unusable passwords; the wizard reports affected recipients and Admin can resend/reset.
- [One trial per billing email still applies] → Signup keeps `TrialAlreadyUsedError`; abandoned identities without activation remain conflicting registrations rather than new trials.
- [Removing verification breaks in-flight links] → Deployment auto-verifies pending identities and removes the UI/routes in the same release.
- [Pre-existing clans would otherwise see onboarding] → Migration backfills `onboarding_completed_at` for all existing clans.
- [D1 and SQLite write shapes differ] → Both paths must use the same validation and batching helpers with parity tests.
- [Role renames can invalidate wizard selections] → Seeded role names are fixed for the wizard; custom role management remains in Admin.

## Migration Plan

1. Add `clans.onboarding_completed_at` and remove billing verification token fields from Drizzle schema, SQLite migration SQL, D1 embedded schema, and generated snapshots.
2. Backfill `onboarding_completed_at` for every existing clan.
3. For unverified billing identities, set `verified_at` to deployment time, clear token fields, and set missing trial dates to deployment time plus configured `trial_days`; leave existing trial dates intact.
4. Deploy server and client together so verification routes, screens, and payload fields disappear with the schema change.
5. Verify schema drift, migration parity, signup/login activation, `/me`, onboarding completion, kiosk creation, and client route checks.
6. Roll back by restoring the pre-deployment application and database; no automatic down migration is planned.
