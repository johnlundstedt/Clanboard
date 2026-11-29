# Proposal

## Why

New clans currently start with an unverified, read-only billing identity and a password chosen during signup. The owner lands in the app before the household is configured, while member and wall-display setup is scattered across Admin screens. Email verification adds another step before the trial starts and does not help the owner actually invite or create family members.

## What Changes

- **BREAKING**: Signup no longer accepts a password or sends a verification link. It accepts a clan name, billing email, and owner display name only.
- **BREAKING**: Signup generates a temporary password for the owner, mails the usual welcome and temporary-password messages, requires email sending to be configured before any clan data is written, and does not open an authenticated session.
- **BREAKING**: Verification links, resend requests, the verification result screen, and verification token fields are removed. Existing unverified billing identities are auto-verified at deploy; identities without trial dates get a fresh trial from deployment time.
- First successful login with the mailed temporary password proves email control, marks the billing identity verified, starts the 30-day trial, then forces the owner to choose a permanent password.
- Add a persisted clan onboarding flag. After the forced password change, the owner is taken to a first-login wizard until they finish or skip; reloading resumes it.
- The wizard prefills the owner as a locked identity row, then collects additional members with a name, one of the seeded family roles (`Parent`, `Older Kids`, `Younger Kids`), optional login/email, and optional birthday.
- Wizard-created login members receive the existing welcome email and temporary password and must change it at first sign-in. Non-login members are created without an email or password.
- Only the signup owner is an admin. The wizard does not grant admin rights to other members.
- Finish commits all additional members in one server-side batch. Invalid or duplicate rows block the batch with inline errors. Emails are sent after the database commit; delivery failures keep the accounts and are reported with existing Admin resend/reset guidance.
- After the member step, the owner may create one named wall display using the existing device/credential flow or skip it. Skipping still completes onboarding; displays can be added later in Admin.
- Signup keeps its rate limit and captcha checks. Abuse checks run before any database writes.
- No new pricing, billing, role, or wall-display model is introduced.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `self-service-signup`: Replace password/verification signup with temporary-password delivery and first-login activation.
- `administration`: Add the persisted first-login wizard, identity-locked owner prefill, seeded-role member batch, and delivery-failure reporting.
- `clan-status`: Define first login as the activation event for trial and write access, including migration of pending clans.
- `kiosk-device-pairing`: Reuse wall-display creation and credential presentation inside onboarding without creating a separate device model.

## Impact

- Server: signup validation and inserts, auth login activation, password setup, `/me`, schema/migration generation, admin member batching, email sending, kiosk device creation, audit behavior, and route cleanup.
- Client: signup screen, check-email state, login handoff, forced-password screen, new onboarding route and wizard screens, router checks, and Admin links for later member/device management.
- Data: add `clans.onboarding_completed_at`; remove billing verification token fields; backfill pre-existing clans as onboarding-complete; auto-verify pending billing identities and seed trial dates.
- APIs: remove verification/resend endpoints; add an onboarding completion endpoint; `/me` gains an onboarding-required signal; signup no longer accepts `password`.
- Email: signup and wizard batching must fail early or report failures clearly when Resend is unavailable.
- Docs/config: README and durable specs must describe temporary-password signup, first-login activation, onboarding completion, and removal of verification links.
- Tests: signup, login, trial activation, migration parity, schema drift, `/me`, onboarding batch validation, email failure reporting, kiosk creation, route inventory, and client wizard flow.
