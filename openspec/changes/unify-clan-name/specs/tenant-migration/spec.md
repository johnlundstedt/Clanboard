# Spec Delta

## MODIFIED Requirements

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

## ADDED Requirements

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
