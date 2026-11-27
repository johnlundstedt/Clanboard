# administration Specification

## Purpose

Defines the separate clan administrator and instance operator roles, their permitted actions, safety rules, support tooling, and audit requirements.

## Requirements

### Requirement: Administrative roles are separate

The system SHALL distinguish a clan admin from an instance operator. A clan admin's authority MUST be limited to one clan; an instance operator's authority covers the whole instance.

#### Scenario: Clan admin scope

- **WHEN** a clan admin manages members or settings
- **THEN** only their own clan is affected

#### Scenario: Operator scope

- **WHEN** an instance operator manages clans
- **THEN** any clan in the instance can be inspected or administered

#### Scenario: No implicit operator escalation

- **WHEN** a user is promoted to admin inside a clan
- **THEN** the user does not gain instance operator privileges

### Requirement: Clan admins can manage members

A clan admin SHALL be able to add, edit, and remove members in their clan and set each member's role, admin flag, login state, email, password, and module overrides. Wall displays are managed separately as devices, not as a generic member type.

#### Scenario: Change a member's role

- **WHEN** a clan admin changes a member's role
- **THEN** that member's permissions in the clan reflect the new role

#### Scenario: Remove a member

- **WHEN** a clan admin removes a member
- **THEN** the member loses access to that clan and their tenant-local assignments are removed

#### Scenario: Foreign member is not manageable

- **WHEN** a clan admin targets a member from another clan
- **THEN** the system reports the member as not found

### Requirement: Clan admins manage wall displays as devices

A clan admin SHALL be able to add, rename, regenerate credentials for, and revoke wall displays in a dedicated admin section. Display management follows `kiosk-device-pairing`; wall displays are not ordinary members and every management action is audited.

#### Scenario: Manage a wall display

- **WHEN** a clan admin adds, renames, regenerates credentials for, or revokes a wall display
- **THEN** the action affects only a device in the admin's clan and writes an audit entry with the actor and target device

#### Scenario: Foreign display is not manageable

- **WHEN** a clan admin targets a display from another clan
- **THEN** the system reports the display as not found and writes no management audit entry for it

### Requirement: Password reset and unlock are safe

A clan admin MUST be able to reset a member's password and clear account lockout. The system MUST deliver a temporary password only to the member's verified email, force a password change on next login, and avoid exposing the temporary password in responses or logs.

#### Scenario: Reset password

- **WHEN** a clan admin resets a member with a valid email
- **THEN** the member receives a temporary password by email and must change it at next sign-in

#### Scenario: Reset without email

- **WHEN** a clan admin attempts to reset a password for a member with no email
- **THEN** the system rejects the reset without generating a password

#### Scenario: Unlock account

- **WHEN** a clan admin unlocks a locked member
- **THEN** failed-attempt state is cleared and the member can sign in again

### Requirement: Operators can manage the clan portfolio

An instance operator SHALL be able to search and inspect clans, view owner and plan information, set default pricing, override per-clan pricing, change operational status, adjust quotas, and add support notes.

#### Scenario: Find a clan

- **WHEN** an operator searches by clan name, slug, owner email, or status
- **THEN** matching clans are returned with their current plan and status

#### Scenario: Set quota override

- **WHEN** an operator sets a quota override for one clan
- **THEN** that clan's limits change while other clans are unaffected

### Requirement: Operator impersonation is auditable and visibly marked

An instance operator MAY open a short-lived support view of a clan. Impersonation MUST be read-only by default, clearly displayed to the viewer, and recorded in the audit log.

#### Scenario: Start impersonation

- **WHEN** an operator starts a support session for a clan
- **THEN** the session is time-limited, banner-marked, read-only, and audited

#### Scenario: Expired impersonation

- **WHEN** an impersonation session expires
- **THEN** support access ends and normal operator access remains

### Requirement: Export, anonymization, and deletion are available

A clan admin SHALL be able to export their clan's data. An instance operator SHALL be able to export, anonymize, or delete a clan after the configured grace period.

#### Scenario: Clan self-export

- **WHEN** a clan admin requests an export
- **THEN** the system provides a portable export of that clan's data

#### Scenario: Operator deletion after grace

- **WHEN** an operator deletes a clan after its grace period has elapsed
- **THEN** the clan's operational data is removed or anonymized according to the request

#### Scenario: Deletion before grace ends

- **WHEN** an operator attempts deletion before the grace period ends
- **THEN** the system rejects or requires explicit override with an audit reason

### Requirement: Sensitive admin actions are audited

The system SHALL record who performed each sensitive administrative action, when it occurred, which clan and user it targeted, and the reason when required. Clan admins SHALL see audit entries for their clan; operators SHALL see entries across clans.

#### Scenario: Role change is audited

- **WHEN** a clan admin changes a member's role
- **THEN** an audit entry records the actor, target member, old and new role, and time

#### Scenario: Pricing override is audited

- **WHEN** an operator changes a clan's price override
- **THEN** an audit entry records the actor, target clan, old and new values, and reason

### Requirement: Clan ownership can be transferred

A clan admin SHALL be able to assign another active admin in the same clan as the owner or primary billing contact. At least one admin MUST remain in the clan after a transfer.

#### Scenario: Valid transfer

- **WHEN** a clan admin transfers ownership to another admin in the same clan
- **THEN** the recipient becomes the owner and the previous owner remains a member

#### Scenario: Last admin cannot be demoted

- **WHEN** a clan admin attempts to remove admin rights from the last admin
- **THEN** the system rejects the change
