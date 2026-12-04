# Spec Delta

## MODIFIED Requirements

### Requirement: Session is bound to one clan

A successful login SHALL bind the session to the authenticated user's clan. Every later API request MUST use that bound clan and MUST NOT trust a client-supplied clan identifier.

#### Scenario: Login binds the clan

- **WHEN** a member of clan `smiths` signs in successfully with their email and password
- **THEN** subsequent API requests are evaluated in the `smiths` clan context

#### Scenario: Conflicting URL slug is ignored

- **WHEN** a user signed into `smiths` opens a legacy `/c/jones/...` URL
- **THEN** the system returns a not-found result without switching tenant context

#### Scenario: Membership mismatch is rejected

- **WHEN** a session's clan does not match the user's current clan
- **THEN** the session is treated as unauthenticated

### Requirement: Tenant-local keys may repeat across clans

Names and time slots that are unique inside a clan SHALL be reusable in a different clan. Uniqueness within one clan MUST still be enforced where it is part of existing behavior. Login email is a global exception and MUST NOT be reused across clans.

#### Scenario: Duplicate role names across clans

- **WHEN** both `smiths` and `jones` define a role named `Parent`
- **THEN** both roles are accepted

#### Scenario: Meal slot collision across clans

- **WHEN** both clans have a meal plan entry for the same date and slot
- **THEN** both entries are accepted

#### Scenario: Duplicate role name within a clan

- **WHEN** an admin creates a second role with the same name in the same clan
- **THEN** the system rejects the duplicate

#### Scenario: Login email is global

- **WHEN** a user in `smiths` and a user in `jones` attempt to use the same normalized login email
- **THEN** the second identity is rejected

## ADDED Requirements

### Requirement: Login email identifies the tenant

The system SHALL resolve the tenant from the globally unique email used at sign-in. A signed-in browser MUST open the application from a slugless entry path using the session's clan.

#### Scenario: Email login opens the app

- **WHEN** a user signs in with a globally unique email and valid password
- **THEN** the session is bound to that user's clan and the app opens at `/`

#### Scenario: Unknown email is rejected

- **WHEN** a user signs in with an email that has no login-capable account
- **THEN** the system rejects sign-in without revealing whether the email exists

### Requirement: Entry tokens identify their clan

Unauthenticated entry tokens MUST carry enough server-side state to identify their clan without a URL tenant identifier. Invitation, verification, and kiosk pairing flows MUST NOT require a client-supplied clan slug.

#### Scenario: Invitation token opens its clan

- **WHEN** an invited user opens `/invite?token=...` with a valid token
- **THEN** the invitation's clan is used for acceptance

#### Scenario: Pairing token opens its clan

- **WHEN** an unpaired wall display opens `/kiosk/pair?token=...` with a valid token
- **THEN** the pairing token's clan and device are used for pairing

#### Scenario: Foreign or stale token is rejected

- **WHEN** a token has expired, was already used, or no longer identifies a valid clan resource
- **THEN** the system rejects the entry without creating a session

### Requirement: Clan URLs are unavailable

Clan-scoped URL prefixes MUST NOT be accepted as entry points. Legacy paths MUST return a not-found result without resolving or revealing a clan.

#### Scenario: Legacy login URL

- **WHEN** a visitor opens `/c/smiths/login`
- **THEN** the system returns a not-found result

#### Scenario: Legacy kiosk URL

- **WHEN** a display opens `/c/smiths/kiosk/pair?token=...`
- **THEN** the system returns a not-found result and does not pair the device

## REMOVED Requirements

### Requirement: Clan slug identifies a clan at entry

**Reason**: A globally unique email login and server-side tokens identify the tenant without a public clan slug. The slug added a required second identifier to signup and URLs.

**Migration**: Use `/login` with an email address, `/invite?token=...` for invitations, `/kiosk/pair?token=...` for wall displays, and the session-bound app at `/`. Legacy `/c/:slug/...` URLs return 404.
