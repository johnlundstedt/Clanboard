# Tasks

## 1. Data model and security primitives

- [x] 1.1 Add `external_identities` to `server/src/schema.ts` with provider/subject uniqueness, nullable user link, normalized email, verification timestamp, last-used timestamp, and pending expiry; verify `npm run typecheck` and generated D1 schema include the table and indexes.
- [x] 1.2 Add provider configuration loading for Google and personal-only Microsoft with client IDs, secrets, callback URLs, issuers, and endpoint discovery; verify unit tests reject missing config and organizational Microsoft authorities.
- [x] 1.3 Add signed, purpose-scoped, short-lived cookie helpers for authorization state, nonce, PKCE verifier, explicit link intent, and pending social signup; verify unit tests cover round-trip, tamper rejection, expiry, and purpose mismatch.

## 2. Provider verification

- [x] 2.1 Add JWKS fetching/caching and ID-token verification with Web Crypto, checking signature, issuer, audience, expiry, subject, and verified email; verify unit tests cover valid tokens and each rejected claim.
- [x] 2.2 Add a Google provider adapter that returns the normalized verified identity; verify unit tests map valid Google claims and reject unverified email.
- [x] 2.3 Add a Microsoft personal-account adapter that returns the normalized verified identity; verify unit tests accept personal accounts and reject work/school issuer or authority values.

## 3. Identity matching and social signup core

- [x] 3.1 Add persistence helpers for external identities, including lookup by provider/subject, pending storage, linking to users, and last-used updates; verify D1 tests cover unique subject enforcement, nullable user links, and email lookups.
- [x] 3.2 Add verified-email matching with auto-link, explicit-link, pending-signup, duplicate, and ineligible-account outcomes; verify unit/D1 tests cover each branch from the `social-sign-in` spec.
- [x] 3.3 Add social signup that binds a pending identity and atomically creates clan, billing identity, owner, defaults, and roles without a password; verify D1 smoke tests confirm no partial records and no temporary-password generation.
- [x] 3.4 Add social activation that reuses trial start, billing verification, owner onboarding state, and clan-bound session issuance while skipping forced password change; verify D1 tests confirm first activation starts trial and later sign-ins do not reset it.
- [x] 3.5 Add link/unlink core rules with audit writes and last-sign-in-method protection; verify D1 tests confirm successful link/unlink, audit entries, and rejection of the last method.

## 4. Server API and deployment parity

- [x] 4.1 Add social start and callback routes under the auth module with rate limits, signed state validation, PKCE handling, and provider error handling; verify integration tests reject missing, mismatched, reused, and expired state.
- [x] 4.2 Add pending social signup completion route that validates clan/admin names and issues the normal session after creation; verify integration tests cover success, validation failure, and no partial writes.
- [x] 4.3 Add Profile → Security link/unlink routes that require an authenticated, non-impersonated session; verify integration tests cover link, unlink, last-method rejection, foreign identity rejection, and audit output.
- [x] 4.4 Register the social routes in both Node and Worker app entry points and keep shared logic free of Node-only APIs; verify both server suites start the module and callback tests pass on Node and D1 configurations.

## 5. Client flows

- [x] 5.1 Expose social auth fields through `client/src/api.js` and client types, including linked providers and local-password availability; verify client typecheck and API helper tests pass.
- [x] 5.2 Add Google and Microsoft sign-in buttons to login and unauthenticated signup surfaces with clear error states; verify client tests render buttons and submit the expected start requests.
- [x] 5.3 Add the pending social signup form with provider-verified email shown read-only and clan/admin names pre-filled from provider profile; verify client tests cover submit, validation errors, and cancellation.
- [x] 5.4 Add Profile → Security link/unlink controls with remaining sign-in method display and last-method messaging; verify client tests cover link start, successful unlink, and disabled unlink for the last method.
- [x] 5.5 Route successful social signup and social login through the existing onboarding and forced-password decision logic; verify client tests confirm social owners see onboarding without a forced-password screen.

## 6. Configuration and documentation

- [x] 6.1 Document Google and personal-Microsoft provider setup, callback URLs, secrets, and deployment configuration in `README.md`; verify the documented names match the configuration loader.
- [x] 6.2 Document social login, social signup, account linking, unlinking, and passwordless behavior in `docs/spec.md`; verify the user-facing flow matches the delta specs.

## 7. Integration verification

- [x] 7.1 Run server typecheck, server tests, client tests, and client production build; verify all commands pass.
- [x] 7.2 Run fresh-install and upgrade smoke tests with social auth configured; verify password users, social signup, social login, and onboarding all work from clean and migrated databases.
- [x] 7.3 Run `npx openspec validate consumer-social-sign-in --strict`; verify the change validates with no errors or warnings.
