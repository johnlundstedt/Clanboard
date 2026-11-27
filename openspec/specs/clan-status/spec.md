# clan-status Specification

## Purpose

Defines operational clan states and how suspension, trial expiry, and disablement affect access, data visibility, and background work.

## Requirements

### Requirement: Operational status has three states

Each clan SHALL have an operational status of `active`, `suspended`, or `disabled`. An instance operator MUST be able to change it and record a reason.

#### Scenario: Operator suspends a clan

- **WHEN** an operator sets a clan to suspended with a reason
- **THEN** the clan's operational status is suspended and the reason is retained for support

#### Scenario: Operator re-enables a clan

- **WHEN** an operator sets a suspended or disabled clan to active
- **THEN** the clan regains normal access without losing data

### Requirement: Suspended clans are read-only

A suspended clan SHALL allow authenticated reads and data export but MUST block all domain writes and tenant-affecting jobs. Users MUST see a clear suspension notice.

#### Scenario: Read while suspended

- **WHEN** a member of a suspended clan opens tasks or dashboard views
- **THEN** the system shows existing data and a suspension notice

#### Scenario: Write while suspended

- **WHEN** a member of a suspended clan attempts to create, edit, or delete domain data
- **THEN** the system rejects the operation without changing data

#### Scenario: Jobs while suspended

- **WHEN** scheduled work reaches a suspended clan
- **THEN** no tenant data is created, updated, or deleted

### Requirement: Disabled clans cannot authenticate

A disabled clan SHALL deny login and API access for its members while retaining its data for operator export or reactivation.

#### Scenario: Login attempt while disabled

- **WHEN** a member of a disabled clan submits valid credentials
- **THEN** login is denied

#### Scenario: Existing session after disablement

- **WHEN** an active session belongs to a clan that becomes disabled
- **THEN** subsequent API requests are denied

#### Scenario: Data retained after disablement

- **WHEN** an operator later reactivates a disabled clan
- **THEN** the clan's data is available unchanged

### Requirement: Trial expiry uses the read-only gate

When a trial ends without a successful subscription, the clan SHALL enter the same read-only behavior as suspension and display an upgrade path. Data MUST remain available and exportable.

#### Scenario: Trial expires

- **WHEN** a trial reaches its end without payment
- **THEN** the clan becomes read-only with an upgrade banner

#### Scenario: Upgrade after expiry

- **WHEN** the clan admin completes checkout after trial expiry
- **THEN** full read-write access is restored

### Requirement: Operational and billing status are independent

Billing status changes MUST NOT silently change operational status except for the explicit trial-expiry transition.

#### Scenario: Payment becomes past due

- **WHEN** a subscription payment fails
- **THEN** billing status becomes past due while operational status remains active

#### Scenario: Support suspension with active billing

- **WHEN** an operator suspends a paid clan for support reasons
- **THEN** billing status remains active

### Requirement: Status is visible to the right roles

Clan admins SHALL be able to see their clan's current operational and billing state. Instance operators SHALL be able to see status and reason for every clan.

#### Scenario: Clan admin views status

- **WHEN** a clan admin opens clan settings or billing
- **THEN** the current operational and billing state is displayed

#### Scenario: Operator views status

- **WHEN** an operator views the clan list
- **THEN** each clan shows operational status, billing status, and current support reason
