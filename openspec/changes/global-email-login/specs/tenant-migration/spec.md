# Spec Delta

## MODIFIED Requirements

### Requirement: Existing installs receive a default clan

On upgrade, the system SHALL create one default clan and assign every existing domain row to it before exposing the upgraded application. Existing users MUST keep their passwords and role assignments. Legacy login-capable accounts without an email MUST be disabled until a unique email is assigned; the system MUST NOT invent synthetic email addresses.

#### Scenario: Upgrade preserves data

- **WHEN** an existing single-household database is upgraded
- **THEN** a default clan exists and all existing members, tasks, lists, meals, calendars, settings, and roles belong to it

#### Scenario: Existing admin can still sign in

- **WHEN** the former admin signs in with the configured `ADMIN_EMAIL` and preserved password after upgrade
- **THEN** the credentials work and the admin lands in the default clan

#### Scenario: Legacy account without email is disabled

- **WHEN** an existing password-bearing account has no email after upgrade
- **THEN** the account cannot sign in until a clan admin assigns a globally unique email

### Requirement: Default clan identity is configurable

The default clan's display name and bootstrap owner email SHALL be configurable at upgrade time and MUST fall back to safe defaults when not supplied. The default clan MUST NOT have a public slug.

#### Scenario: Configured default clan

- **WHEN** an operator supplies a clan name and bootstrap owner email for upgrade
- **THEN** the inserted default clan uses the supplied name and its owner uses the supplied email

#### Scenario: No configuration supplied

- **WHEN** an operator upgrades without clan configuration
- **THEN** the system uses a generic display name and requires `ADMIN_EMAIL` for the bootstrap owner

### Requirement: Migration is idempotent

The migration SHALL be safe to run more than once. Repeated runs MUST NOT duplicate the default clan, duplicate rows, recreate a removed slug, or corrupt tenant assignments.

#### Scenario: Migration runs twice

- **WHEN** the tenant migration is applied a second time
- **THEN** the same single default clan and unchanged row assignments remain

#### Scenario: Boot migrations run after tenant migration

- **WHEN** module boot migrations run after the tenant migration
- **THEN** tenant columns, constraints, and indexes remain intact and no slug column is recreated

### Requirement: Tenant-scoped constraints replace global ones

The upgrade SHALL convert globally unique keys into tenant-scoped keys while preserving existing values. This includes settings, modules, roles, role grants, user module overrides, task categories, assignees, occurrences, meal slots, and calendar cache entries. Login email is an explicit global exception.

#### Scenario: Existing unique values survive

- **WHEN** an existing database has one role named `Parent` and one meal slot per date
- **THEN** those rows remain valid under tenant-scoped constraints

#### Scenario: New second clan may reuse values

- **WHEN** a second clan is created after upgrade
- **THEN** it may define the same role names and meal slots as the default clan

#### Scenario: Login email cannot be reused

- **WHEN** a second clan attempts to use an email already assigned as another user's login username
- **THEN** the system rejects the identity

## ADDED Requirements

### Requirement: Email identity migration is explicit

The migration SHALL normalize existing non-null emails, validate global uniqueness before enforcing it, and backfill only identities that can be determined unambiguously from existing billing or bootstrap configuration.

#### Scenario: Duplicate emails are detected

- **WHEN** the migration finds two users with the same normalized non-null email
- **THEN** startup stops with an actionable error identifying the duplicate identity condition

#### Scenario: Owner email is backfilled from billing

- **WHEN** the default clan has exactly one billing identity email and no conflicting user email
- **THEN** that email becomes the bootstrap owner's login email

#### Scenario: No synthetic email is generated

- **WHEN** an existing user has no email and no unambiguous billing or configured email source
- **THEN** the migration leaves the email empty and disables that user's login
