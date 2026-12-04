# clan-tenancy Specification

## Purpose

Defines how one Clanboard instance separates clans, resolves clan-scoped entry URLs, and binds every authenticated request to validated tenant context.

## Requirements

### Requirement: Session is bound to one clan

A successful password, social, or token-based login SHALL bind the session to the authenticated user's clan. Every later API request MUST use that bound clan and MUST NOT trust a client-supplied clan identifier.

#### Scenario: Login binds the clan

- **WHEN** a member of clan `smiths` signs in successfully with a password or social provider
- **THEN** subsequent API requests are evaluated in the `smiths` clan context

#### Scenario: Conflicting URL slug is ignored

- **WHEN** a user signed into `smiths` opens a legacy `/c/jones/...` URL
- **THEN** the system returns a not-found result without switching tenant context

#### Scenario: Membership mismatch is rejected

- **WHEN** a session's clan does not match the user's current clan
- **THEN** the session is treated as unauthenticated

### Requirement: Cross-clan resources are indistinguishable from missing resources

The system MUST NOT return data, metadata, or existence signals for a resource belonging to a different clan.

#### Scenario: Foreign task id

- **WHEN** a member of clan `smiths` requests a task that belongs to clan `jones`
- **THEN** the system responds as though the task does not exist

#### Scenario: Foreign member id

- **WHEN** an admin in clan `smiths` attempts to edit a member from clan `jones`
- **THEN** the system denies the operation as not found

### Requirement: Reads and writes are tenant-scoped

All domain reads and writes SHALL be limited to the session clan. Domain data includes tasks, lists, meal plans, calendar connections and cache, dashboard data, holidays, members, roles, module settings, and configuration settings.

#### Scenario: Dashboard reads only own clan

- **WHEN** a member of clan `smiths` opens the dashboard
- **THEN** the response contains only `smiths` members, tasks, meals, events, and holidays

#### Scenario: Mutation affects only own clan

- **WHEN** a member of clan `smiths` creates or edits a domain record
- **THEN** no record in any other clan is created, changed, or deleted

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

### Requirement: Realtime events do not cross clans

Realtime notifications SHALL be delivered only to sessions belonging to the clan that produced the change. A client's change cursor MUST NOT be advanced by another clan's changes.

#### Scenario: Change in another clan

- **WHEN** clan `jones` changes a task while a `smiths` client is polling
- **THEN** the `smiths` client receives no notification for that change

#### Scenario: Manual refresh remains scoped

- **WHEN** a `smiths` user manually refreshes the current view
- **THEN** only `smiths` data is reloaded

### Requirement: Scheduled work is tenant-scoped

Background and scheduled work SHALL run once per eligible clan with that clan's context. A clan's job MUST NOT read or write another clan's data.

#### Scenario: Recurring task materialization

- **WHEN** the recurring-task job runs for multiple clans
- **THEN** each clan's occurrences are created only from that clan's tasks

#### Scenario: Calendar sync

- **WHEN** the calendar sync job runs
- **THEN** each clan's connections are synced once and only into that clan's cache

### Requirement: Uploads are tenant-scoped

Uploaded files SHALL belong to one clan and MUST NOT be retrievable through a different clan's session or URL.

#### Scenario: Upload stores clan ownership

- **WHEN** a `smiths` member uploads a photo
- **THEN** the resulting file is associated with `smiths`

#### Scenario: Cross-clan upload access is denied

- **WHEN** a `jones` session requests a file owned by `smiths`
- **THEN** the system denies access

### Requirement: Login email identifies the tenant

The system SHALL resolve the tenant from the globally unique email used at sign-in. A signed-in browser MUST open the application from a slugless entry path using the session's clan.

#### Scenario: Email login opens the app

- **WHEN** a user signs in with a globally unique email and valid password
- **THEN** the session is bound to that user's clan and the app opens at `/app`

#### Scenario: Unknown email is rejected

- **WHEN** a user signs in with an email that has no login-capable account
- **THEN** the system rejects sign-in without revealing whether the email exists

### Requirement: Entry tokens identify their clan

Unauthenticated entry tokens MUST carry enough server-side state to identify their clan without a URL tenant identifier. Invitation, verification, and kiosk pairing flows MUST NOT require a client-supplied clan slug.

#### Scenario: Invitation token opens its clan

- **WHEN** an invited user opens `/app/invite?token=...` with a valid token
- **THEN** the invitation's clan is used for acceptance

#### Scenario: Pairing token opens its clan

- **WHEN** an unpaired wall display opens `/app/kiosk/pair?token=...` with a valid token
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

### Requirement: Social identity resolves one tenant

The system SHALL resolve the tenant for a social callback from the linked user or pending social signup context. Provider profile fields and client-supplied clan identifiers MUST NOT select or switch tenant context.

#### Scenario: Linked user resolves the tenant

- **WHEN** a linked social identity authenticates successfully
- **THEN** the tenant is resolved from that user's clan

#### Scenario: Pending signup resolves no tenant

- **WHEN** an unmatched social identity has only a pending signup context
- **THEN** no authenticated clan session is issued until signup creates the clan and owner

#### Scenario: Provider profile cannot select a tenant

- **WHEN** a provider profile contains a clan name, domain, or identifier
- **THEN** the system ignores it for tenant resolution
