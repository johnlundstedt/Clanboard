# tenant-migration Specification

## Purpose

Defines how an existing single-household Clanboard installation is upgraded into a tenant-scoped instance without losing data, logins, or configuration.

## Requirements

### Requirement: Existing installs receive a default clan

On upgrade, the system SHALL create one default clan and assign every existing domain row to it before exposing the upgraded application. Existing users MUST keep their passwords and role assignments.

#### Scenario: Upgrade preserves data

- **WHEN** an existing single-household database is upgraded
- **THEN** a default clan exists and all existing members, tasks, lists, meals, calendars, settings, and roles belong to it

#### Scenario: Existing admin can still sign in

- **WHEN** the former admin signs in after upgrade
- **THEN** the credentials work and the admin lands in the default clan

### Requirement: Default clan identity is configurable

The default clan's slug and display name SHALL be configurable at upgrade time and MUST fall back to safe defaults when not supplied.

#### Scenario: Configured default clan

- **WHEN** an operator supplies a clan slug and name for upgrade
- **THEN** the inserted default clan uses those values

#### Scenario: No configuration supplied

- **WHEN** an operator upgrades without clan configuration
- **THEN** the system uses the default slug `default` and a generic display name

### Requirement: Migration is idempotent

The migration SHALL be safe to run more than once. Repeated runs MUST NOT duplicate the default clan, duplicate rows, or corrupt tenant assignments.

#### Scenario: Migration runs twice

- **WHEN** the tenant migration is applied a second time
- **THEN** the same single default clan and unchanged row assignments remain

#### Scenario: Boot migrations run after tenant migration

- **WHEN** module boot migrations run after the tenant migration
- **THEN** tenant columns, constraints, and indexes remain intact

### Requirement: Tenant-scoped constraints replace global ones

The upgrade SHALL convert globally unique keys into tenant-scoped keys while preserving existing values. This includes settings, modules, roles, role grants, user module overrides, task categories, assignees, occurrences, meal slots, and calendar cache entries.

#### Scenario: Existing unique values survive

- **WHEN** an existing database has one role named `Parent` and one meal slot per date
- **THEN** those rows remain valid under tenant-scoped constraints

#### Scenario: New second clan may reuse values

- **WHEN** a second clan is created after upgrade
- **THEN** it may define the same role names and meal slots as the default clan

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
