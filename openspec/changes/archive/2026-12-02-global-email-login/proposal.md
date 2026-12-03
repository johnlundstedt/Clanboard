# Proposal

## Why

Clan URLs currently use a slug to select the tenant before login because login identity is a tenant-local display name. That makes signup ask users to invent and type a second identifier, and it leaves duplicate names ambiguous on the global login page. Making the login username a globally unique email address removes the need for a tenant identifier in URLs and gives every login-capable account a recovery address.

## What Changes

- **BREAKING**: Clan members and admins log in with a normalized email address and password instead of a display name and password.
- **BREAKING**: `users.email` becomes the globally unique login username for login-capable clan users. One email maps to one user and one clan across the instance; duplicate normalized emails are rejected.
- **BREAKING**: The `clans.slug` column, validation, uniqueness rule, configuration, and public URLs are removed. Legacy `/c/:slug/...` paths return 404.
- **BREAKING**: Tenant context at entry comes from the authenticated session, invitation token, kiosk pairing token, or verification token. Signup, login, invite, kiosk pairing, billing return, and the app shell no longer include a clan slug.
- Display `name` remains a separate tenant-local label and is not a login credential.
- `login_enabled` becomes the effective gate for email/password login. A login-capable user must have a unique email, a password, and login enabled. Non-login members and hidden kiosk users may have no email and cannot use the normal login form.
- Password reset and unlock continue to use the user's email; reset without email remains rejected.
- Signup supplies clan name, display name, billing email, and password. The owner's login email is the billing email; billing email remains a separate contact field that ownership transfer can update.
- Instance operators continue to sign in through the separate `OPERATOR_USERNAME` flow and are not part of this identity change.
- Existing installs are migrated explicitly: `ADMIN_EMAIL` supplies the bootstrap owner email, unambiguous billing identities can backfill owner emails, legacy password accounts without email are disabled until assigned, and duplicate normalized emails stop migration with an actionable error.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `clan-tenancy`: Replace slug-addressed entry URLs with session-, token-, and credential-derived tenant context; remove conflicting slug URLs.
- `self-service-signup`: Replace unique slug input with globally unique email identity and slugless signup entry.
- `kiosk-device-pairing`: Replace slug-scoped pairing URLs with token-derived clan/device pairing and slugless kiosk views.
- `tenant-migration`: Remove slug configuration/schema and define explicit email backfill, duplicate handling, and disable-until-assigned behavior.
- `administration`: Define globally unique member emails, email-as-username behavior, and non-login/no-email account rules.

## Impact

- Server: auth verification and recovery, signup, invitations, kiosk pairing, billing return URLs, landing/entry routing, `/me` payload, admin member create/update, ownership transfer, operator portfolio/search, and migration/schema generation.
- Client: login, signup, invite, kiosk pairing, billing, navigation router, session helpers, and all URL construction that previously used `/c/:slug`.
- Data: drop `clans.slug` and its unique index; add case-insensitive uniqueness for non-null normalized `users.email`; backfill or disable legacy accounts.
- APIs: login and forgot-password switch from `name` to `email`; slug validation and slug-bearing payload fields are removed; old clan routes return 404.
- Docs/config: README URL table and development instructions, `CLAN_SLUG` removal, new `ADMIN_EMAIL`, and durable specs listed above.
- Tests: identity, login/lockout/recovery, signup, invites, kiosk pairing, cross-tenant isolation, routing, migration parity, billing URLs, operator portfolio, and admin member management fixtures.
