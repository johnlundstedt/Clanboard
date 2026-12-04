# tenant-migration Specification

## Purpose

Defines how an existing single-household Clanboard installation is upgraded into a tenant-scoped instance without losing data, logins, or configuration.

## Requirements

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

The default clan's bootstrap owner email SHALL be configurable at upgrade time. The default clan's display name MUST NOT be configurable through the environment: a new install SHALL create the default clan with a generic placeholder name, and the system MUST NOT overwrite an existing clan's name at boot. The default clan MUST NOT have a public slug.

#### Scenario: Configured default clan

- **WHEN** an operator supplies a bootstrap owner email for upgrade
- **THEN** the default clan's owner uses the supplied email

#### Scenario: No configuration supplied

- **WHEN** an operator installs with an empty database and no clan configuration
- **THEN** the default clan is created with a generic placeholder name that a clan admin can change in Basic Settings

#### Scenario: Boot preserves the clan name

- **WHEN** a clan admin has renamed the default clan and the server restarts
- **THEN** the default clan keeps the admin's chosen name

#### Scenario: Legacy name variable is ignored

- **WHEN** a deployment still sets `CLAN_NAME`
- **THEN** the setting has no effect on any clan's name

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

### Requirement: Node SQLite and Worker D1 upgrades behave the same

The tenant schema and migration behavior SHALL be equivalent on both supported backends. Generated worker schema artifacts MUST match the generated migration SQL.

#### Scenario: SQLite upgrade

- **WHEN** the migration is applied to a container SQLite database
- **THEN** the resulting tenant schema and data match the expected model

#### Scenario: D1 upgrade

- **WHEN** the Worker applies its embedded schema to an empty or existing D1 database
- **THEN** the same tenant schema and behavior are present

#### Scenario: Generated schema drift

- **WHEN** the embedded worker schema differs from the generated migration SQL
- **THEN** validation fails

### Requirement: Failed migration does not expose a partial application

If tenant migration cannot complete, the system MUST fail startup with an actionable error and MUST NOT serve requests against a partially migrated database.

#### Scenario: Migration error

- **WHEN** a required migration statement fails
- **THEN** startup stops with an error identifying the migration problem

#### Scenario: Rollback from backup

- **WHEN** an operator restores the pre-migration backup
- **THEN** the application starts in its original single-household state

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

### Requirement: Legacy Basic Settings clan names migrate into the clan name

On upgrade, the system SHALL copy each clan's non-empty legacy Basic Settings clan name into that clan's name and then remove the legacy value. Clans without a legacy value MUST keep their existing name. The migration MUST be safe to run more than once.

#### Scenario: Legacy name is migrated

- **WHEN** a clan named "My Clan" has a legacy Basic Settings clan name "Fraser" and the system upgrades
- **THEN** the clan's name is "Fraser" and no legacy value remains

#### Scenario: Blank legacy name is ignored

- **WHEN** a clan named "The Smiths" has an empty legacy Basic Settings clan name
- **THEN** the clan's name stays "The Smiths" and the empty legacy value is removed

#### Scenario: Migration runs twice

- **WHEN** the upgrade runs again after a clan admin renamed the clan
- **THEN** the admin's chosen name is unchanged
