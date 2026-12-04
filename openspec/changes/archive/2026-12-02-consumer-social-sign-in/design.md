# Design

## Context

Current authentication is email/password based. Signup creates a clan, pending billing identity, and owner with a generated temporary password; first owner login activates the trial, forces a password change, and starts the owner wizard. Sessions are signed cookies bound to one clan. `users.password_hash` is already nullable. See `proposal.md` for motivation and the delta specs for required behavior.

## Goals / Non-Goals

**Goals:**

- Add Google and personal-Microsoft sign-in without changing the existing password login path.
- Reuse the current session, trial activation, onboarding, tenant scoping, abuse controls, and audit infrastructure.
- Keep social-created users passwordless while still allowing a local password later.
- Make account matching safe: verified email auto-links only to one eligible user; everything else requires an authenticated link step or social signup.

**Non-Goals:**

- Work/school Microsoft accounts, Apple, GitHub, or other providers.
- Removing email/password sign-in or forcing existing users to link a provider.
- New session storage or client-supplied tenant selection.
- Provider-specific profile fields selecting a clan.

## Decisions

### Use OIDC authorization code flow with PKCE

Both providers will use authorization-code + PKCE flows handled entirely by the server. Implicit/hybrid flows are rejected because they expose tokens to the browser. Provider-specific adapters will share one core callback pipeline while owning endpoint and claim differences. Google uses its standard consumer issuer; Microsoft is locked to the personal-accounts authority, not the common organizational endpoint.

### Verify ID tokens with Web Crypto

The server will verify ID-token signatures against provider JWKS using Web Crypto, with short-lived in-process caches and fail-closed behavior on fetch or validation errors. Validation MUST check issuer, audience, expiry, subject, and email verification. No new authentication dependency is introduced; a third-party JWT library was considered but would add Worker compatibility and supply-chain surface for a small verification need.

### Use signed, purpose-scoped cookies for transient OAuth state

Authorization state, nonce, PKCE verifier, explicit-link intent, and pending-social-signup context will be carried in short-lived signed cookies built from the existing HMAC cookie primitives. Each cookie has a distinct purpose string so it cannot be replayed into another flow. This avoids a new database table for transient state and works in both Node and Worker deployments.

### Add a durable external identities table

A new `external_identities` table stores provider, provider subject, normalized email, verification timestamp, linked user id, last-used timestamp, and pending expiry. The unique key is `(provider, provider_subject)`; the user id is nullable so an unmatched verified identity can wait for either explicit linking or social signup. Provider subject is authoritative; email is mutable matching data.

### Match by verified email with an eligibility gate

Callback handling follows this order:

1. Verify state, PKCE, ID token, subject, and verified email.
2. If the provider subject is already linked, confirm the linked user is eligible and sign in.
3. If this is an authenticated Profile → Security link flow, attach the identity to the current user.
4. Otherwise, find eligible login users by normalized email.
5. Exactly one eligible match auto-links and signs in.
6. No match creates a pending social signup context.
7. Multiple, disabled, locked, kiosk, system, operator, or impersonated matches are rejected.

This keeps consumer login low-friction while avoiding silent merges into privileged or non-login identities.

### Treat social signup as immediate activation

When an unmatched verified user completes the clan/admin name form, the server creates the clan, billing identity, owner, defaults, and roles in one transaction or D1 batch, binds the pending identity to the new owner, marks the billing identity verified, starts the trial, and issues the normal clan-bound session. The owner then enters the existing onboarding wizard; the forced-password screen is skipped.

### Keep password semantics explicit

Social owners and members are created with a null password hash and `must_change_password = false`. “Set password” becomes “Add password” in Profile → Security. Admin password reset remains valid only for users with a local password. Unlink is blocked when it would leave no local password and no linked provider.

### Share core logic across Node and Worker

OIDC verification, identity matching, signup binding, and audit writes live in core modules that use `fetch`, Web Crypto, and the existing Drizzle database client. The auth module exposes Hono routes registered by both `server/src/index.ts` and `server/src/worker.ts`. No Node-only crypto, filesystem, or session APIs are used in shared paths.

### Audit and rate-limit sensitive actions

Link and unlink write `audit_entries` with actor, target user, clan, provider, and time. Authorization starts, callbacks, pending signup completion, link, and unlink use the existing rate-limit helper with dedicated action names. Captcha remains on email signup; social flows rely on rate limits and provider verification.

## Risks / Trade-offs

- **Verified email auto-link could surprise a user** → Only exact normalized matches are eligible; privileged and non-login accounts are rejected; link/unlink is audited.
- **Provider emails can change or be reused** → Provider subject remains the stable identity; email changes update the identity row; collisions require explicit resolution instead of silent reassignment.
- **JWKS fetch failure blocks sign-in** → Cache keys briefly and fail closed; no unverified token is accepted.
- **Microsoft personal-only scope excludes work/school users** → Use the personal authority and show a clear unsupported-account error instead of accepting directory accounts.
- **Passwordless users could be locked out** → Preserve the last-sign-in-method guard and make unlink show remaining methods.
- **Social signup bypasses email delivery setup** → Provider verification is the email proof; billing/trial uniqueness checks still apply.
- **Pending identities could accumulate** → Store pending expiry and ignore or clean up expired pending rows.

## Migration Plan

1. Add the `external_identities` table and indexes through Drizzle and D1 schema generation.
2. Deploy server code with provider configuration absent so no buttons or callbacks are active.
3. Configure Google and personal-Microsoft client IDs, secrets, and callback URLs.
4. Enable client buttons and pending social signup form.
5. Verify password login remains unchanged and social auth works on Node and Worker deployments.

Rollback: remove provider configuration and hide client buttons. Existing linked identities remain inert; no user or clan data needs to be rewritten.
