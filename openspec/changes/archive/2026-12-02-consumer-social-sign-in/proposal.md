# Proposal

## Why

Clanboard targets end-consumers, where familiar social sign-in is a major onboarding and return-login expectation. The current passwordless signup flow still mails a temporary password and forces a password change, which creates avoidable friction and depends on Resend being configured.

## What Changes

- Add Google and personal Microsoft account sign-in to the login and signup screens.
- Add server-side OAuth/OIDC authorization-code flows with PKCE, signed state/nonce cookies, provider adapters, and callback endpoints that work on both Node and Worker deployments.
- Store external identities by provider and provider subject, linked to one Clanboard user.
- Auto-link a verified provider email when it matches exactly one eligible existing user; require explicit linking from Profile → Security in every other case.
- Create passwordless accounts for social users: no temporary password, no forced password change, and an optional local password added later from Profile → Security.
- Let unmatched social users complete a pre-filled clan/admin name form, then create the clan, billing identity, owner, defaults, and roles atomically without temporary-password email.
- Treat a verified provider email as proof of billing-email control for first social owner sign-in, reusing trial activation and the owner onboarding wizard.
- Allow unlinking from Profile → Security only while at least one sign-in method remains.
- Deny social authentication for disabled, locked, kiosk, system, operator, or impersonated sessions and audit link/unlink actions.
- Keep sessions as signed cookies bound to the authenticated user's clan.
- No breaking changes for existing email/password users.

## Capabilities

### New Capabilities

- `social-sign-in`: Provider authentication, external identity storage, verified-email matching, social signup, session issuance, explicit linking, and unlink safety rules.

### Modified Capabilities

- `self-service-signup`: Social signup creates the same clan/billing/owner structures without a temporary password, while preserving trial eligibility and abuse checks.
- `administration`: Profile → Security gains social identity management, passwordless-user rules, last-sign-in-method protection, and audit expectations.
- `clan-tenancy`: Social authentication resolves the tenant from the linked user and issues the same clan-bound session as password login.

## Impact

- Server: `server/src/core/auth.ts`, `server/src/core/signup.ts`, `server/src/schema.ts`, `server/src/web/session.ts`, `server/src/web/security.ts`, `server/src/web/helpers.ts`, a new social-auth core/module, and Node/Worker app registration.
- Persistence: new external identity table and migration/drizzle artifacts; no new session table is required.
- Client: `client/src/App.jsx`, `client/src/api.js`, `client/src/router.js`, login/signup buttons, pending social signup form, and Profile → Security link/unlink controls.
- Configuration: Google and Microsoft client IDs/secrets, provider callback URLs, and personal-Microsoft-only authority configuration.
- Testing/docs: unit, D1, smoke, and client coverage plus `README.md` and `docs/spec.md` updates.
