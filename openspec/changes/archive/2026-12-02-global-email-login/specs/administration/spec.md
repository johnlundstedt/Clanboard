# Spec Delta

## MODIFIED Requirements

### Requirement: Clan admins can manage members

A clan admin SHALL be able to add, edit, and remove members in their clan and set each member's role, admin flag, login state, email, password, and module overrides. A member's email is their globally unique login username when login is enabled; duplicate normalized emails MUST be rejected across the instance. Non-login members MAY have no email. Wall displays are managed separately as devices, not as a generic member type.

#### Scenario: Change a member's role

- **WHEN** a clan admin changes a member's role
- **THEN** that member's permissions in the clan reflect the new role

#### Scenario: Remove a member

- **WHEN** a clan admin removes a member
- **THEN** the member loses access to that clan and their tenant-local assignments are removed

#### Scenario: Foreign member is not manageable

- **WHEN** a clan admin targets a member from another clan
- **THEN** the system reports the member as not found

#### Scenario: Duplicate login email is rejected

- **WHEN** a clan admin assigns a member an email already used by another user anywhere in the instance
- **THEN** the system rejects the change without modifying either user

#### Scenario: Non-login member has no email

- **WHEN** a clan admin creates a member with login disabled and no email
- **THEN** the member is created and cannot use email/password sign-in

### Requirement: Password reset and unlock are safe

A clan admin MUST be able to reset a member's password and clear account lockout. The system MUST deliver a temporary password only to the member's verified login email, force a password change on next login, and avoid exposing the temporary password in responses or logs.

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

An instance operator SHALL be able to search and inspect clans, view owner and plan information, set default pricing, override per-clan pricing, change operational status, adjust quotas, and add support notes. Operator search SHALL support clan name, owner email, login email, and status.

#### Scenario: Find a clan

- **WHEN** an operator searches by clan name, owner email, login email, or status
- **THEN** matching clans are returned with their current plan and status

#### Scenario: Set quota override

- **WHEN** an operator sets a quota override for one clan
- **THEN** that clan's limits change while other clans are unaffected

## ADDED Requirements

### Requirement: Member login identity is email

Clan member display names SHALL remain tenant-local labels and MUST NOT be used as login credentials. A globally unique email SHALL identify exactly one login-capable user and therefore one clan.

#### Scenario: Display names may repeat

- **WHEN** two clans each have a member named `Ada`
- **THEN** both display names are accepted

#### Scenario: Login email cannot repeat

- **WHEN** a second clan attempts to create a login-capable user with an email already used in the first clan
- **THEN** the system rejects the second user

#### Scenario: Login does not use display name

- **WHEN** a user attempts to sign in with a display name instead of an email
- **THEN** the system rejects the attempt

### Requirement: Billing contact changes are separate from login identity

Changing a clan's billing email SHALL update the billing contact for that clan and MUST NOT change any user's login email.

#### Scenario: Ownership transfer updates billing contact

- **WHEN** a clan owner transfers ownership to another active admin
- **THEN** the billing contact becomes the recipient's email and the recipient's login email remains unchanged

#### Scenario: Billing email differs from owner login

- **WHEN** a clan's billing contact differs from the owner's login email
- **THEN** sign-in continues to use the owner's login email
