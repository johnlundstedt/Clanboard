# Design

## Context

See `proposal.md` for motivation. The current session is already bound to a clan id and every authenticated request is scoped from that session. The slug is only an entry-time selector: it disambiguates name/password login and appears in generated invite, kiosk, verification-adjacent, and billing URLs. Login currently reads `users.name`, and email is nullable with no uniqueness constraint, so several legacy accounts can sign in without an email.

The change is cross-cutting: identity, routing, generated links, schema migration, admin management, and both SQLite and D1 schema artifacts must move together.

## Goals / Non-Goals

**Goals:**

- Make a normalized `users.email` the globally unique login username for every email/password clan user.
- Derive clan context from session or server-side token state, never from a public tenant identifier.
- Preserve passwords and role assignments through migration while explicitly handling missing or duplicate emails.
- Keep hidden kiosk users token-only and non-login members email-less.
- Keep generated schema artifacts and migration SQL equivalent across SQLite and D1.

**Non-Goals:**

- Changing instance operator authentication; operators remain on `OPERATOR_USERNAME`.
- Introducing multi-clan membership for one human; one email maps to one user in one clan.
- Building a compatibility layer for legacy `/c/:slug/...` URLs.
- Redesigning billing webhooks; provider events already identify clans by id.
- Rewriting stored historical audit entries that contain old slug values.

## Decisions

### Decision 1: Email is the username; display name stays separate

`verifyCredentials` and forgot-password lookup will select login-capable users by normalized email. `users.name` remains a tenant-local display name used throughout the UI and member lists. Login requests send `email` and `password`; sending a display name is rejected.

Alternative considered: keep name login but require a globally unique name. Rejected because users already have email addresses for recovery, and display names are intentionally reusable across clans.

### Decision 2: `login_enabled` becomes the effective login gate

Email/password login requires a non-null unique email, a password hash, and `login_enabled`. Admins, kiosk users, system accounts, and ordinary members no longer bypass that gate. Kiosk sessions continue through pairing tokens and remain independent of normal login state.

Alternative considered: infer loginability from the presence of a password hash. Rejected because existing password-bearing no-email accounts would remain ambiguous and because admin UI already exposes `login_enabled`.

### Decision 3: Nullable email with a normalized unique partial index

`users.email` remains nullable for non-login people and hidden kiosk users. All writes normalize email to lowercase. A unique partial index applies to non-null normalized emails, so one email identifies one user across the instance while null values remain allowed.

Alternative considered: `NOT NULL` on all users with synthetic emails for kiosk accounts. Rejected because it conflicts with durable admin/kiosk behavior and creates fake identities.

### Decision 4: No public tenant key

The `/c/:slug` prefix is removed from server routes, Worker routing, client router, API payloads, generated links, operator views, and tests. The session cookie remains clan-bound. Invite and kiosk tokens are looked up by hash and carry their clan in the database row. Verification tokens continue to identify their own billing identity.

Alternative considered: replace slug with an opaque public clan id. Rejected because the user-selected model has no need to display or share a tenant identifier; tokens and sessions are sufficient.

### Decision 5: Explicit migration with no synthetic identities

`CLAN_SLUG` is removed. `ADMIN_EMAIL` becomes the bootstrap owner email. Migration preflights duplicate normalized emails and fails with an actionable report. Owner emails are backfilled only from a single unambiguous billing identity or explicit configuration. Other password-bearing accounts without email keep their password and role but have login disabled until an admin assigns a unique email.

Alternative considered: generate placeholder emails such as `user-<id>@invalid.local`. Rejected because they would look real, interfere with password reset, and hide bad data.

### Decision 6: Legacy URLs return 404

No `/c/:slug/...` compatibility parser is kept. Existing invite, kiosk, billing return, and bookmark links using the old prefix stop working after deployment. Token TTLs limit invite and kiosk exposure.

Alternative considered: redirect old paths to slugless equivalents. Rejected to remove slug handling completely.

## Risks / Trade-offs

- [One email per clan member blocks a human from joining multiple clans] → Accepted as the identity model; multi-clan membership would require a separate memberships design.
- [Legacy no-email admin loses login until `ADMIN_EMAIL` or backfill is set] → Document `ADMIN_EMAIL` as required for bootstrap; migration emits actionable errors.
- [Duplicate existing emails stop startup] → Preflight before DDL changes and report the conflicting condition.
- [In-flight invite, kiosk QR, and Stripe return URLs break] → Token TTLs limit invite/kiosk impact; announce the breaking URL change before rollout.
- [Case-insensitive uniqueness depends on normalized writes] → Normalize at every write path and enforce with a partial unique index plus tests.
- [Dropping slug is not automatically reversible] → Rollback only by restoring a pre-migration backup.
- [Operator search loses slug text] → Search owner email, login email, clan name, and status instead.

## Migration Plan

1. Preflight existing databases: detect duplicate normalized non-null emails and unresolved legacy no-email accounts.
2. Normalize stored non-null emails to lowercase.
3. Add the global unique partial index for non-null normalized emails.
4. Backfill bootstrap owner email from `ADMIN_EMAIL`, or from a single unambiguous billing identity.
5. Disable login for remaining no-email accounts while preserving password hashes and roles.
6. Remove `clans.slug` and its unique index from SQLite migration SQL, D1 embedded schema, tenant bootstrap SQL, and generated snapshots.
7. Deploy server and client together so old `/c/:slug` routes, links, and payload fields are removed in the same release.
8. Verify parity between generated migration SQL and D1 schema, then run identity, routing, signup, invite, kiosk, billing, and migration suites.
9. Roll back by restoring the pre-deployment database and application version; no automatic down migration is planned.
