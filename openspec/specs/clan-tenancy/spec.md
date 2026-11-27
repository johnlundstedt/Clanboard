# clan-tenancy Specification

## Purpose

Defines how one Clanboard instance separates clans, resolves clan-scoped entry URLs, and binds every authenticated request to validated tenant context.

## Requirements

### Requirement: Clan slug identifies a clan at entry

The system SHALL resolve a URL slug to exactly one clan for signup, login, invite, kiosk, and kiosk-pairing entry points. An unknown or ineligible slug MUST NOT expose clan data.

#### Scenario: Known slug resolves

- **WHEN** a user opens `/c/smiths/login` and `smiths` is a known clan
- **THEN** the login screen is scoped to the `smiths` clan

#### Scenario: Unknown slug is rejected

- **WHEN** a user opens a clan URL with a slug that does not exist
- **THEN** the system returns a not-found result without revealing whether other clans exist

#### Scenario: Pairing URL resolves to a clan

- **WHEN** a user opens `/c/smiths/kiosk/pair` and `smiths` is a known clan
- **THEN** the pairing credential is validated only against the `smiths` clan
- **AND** an unknown slug is rejected without revealing whether other clans exist

### Requirement: Session is bound to one clan

A successful login SHALL bind the session to the authenticated user's clan. Every later API request MUST use that bound clan and MUST NOT trust a client-supplied clan identifier.

#### Scenario: Login binds the clan

- **WHEN** a member of clan `smiths` signs in successfully
- **THEN** subsequent API requests are evaluated in the `smiths` clan context

#### Scenario: Conflicting URL slug is ignored

- **WHEN** a user signed into `smiths` opens a page under `/c/jones/...`
- **THEN** the system rejects or redirects the request instead of switching tenant context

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

Names and time slots that are unique inside a clan SHALL be reusable in a different clan. Uniqueness within one clan MUST still be enforced where it is part of existing behavior.

#### Scenario: Duplicate role names across clans

- **WHEN** both `smiths` and `jones` define a role named `Parent`
- **THEN** both roles are accepted

#### Scenario: Meal slot collision across clans

- **WHEN** both clans have a meal plan entry for the same date and slot
- **THEN** both entries are accepted

#### Scenario: Duplicate role name within a clan

- **WHEN** an admin creates a second role with the same name in the same clan
- **THEN** the system rejects the duplicate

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
