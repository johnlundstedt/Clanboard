# Spec Delta

## MODIFIED Requirements

### Requirement: Clan admins can manage members

A clan admin SHALL add, edit, and remove members and set role, admin flag, login state, email, password, and module overrides. Login emails MUST be globally unique; non-login members MAY have no email, and social-linked members MAY have no local password. Wall displays remain devices. The owner-only first-login wizard creates members by the same rules and MUST NOT grant admin rights.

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

- **WHEN** a clan admin or onboarding batch assigns a member an email already used by another login-capable user anywhere in the instance
- **THEN** the system rejects the change or batch without modifying either user

#### Scenario: Non-login member has no email

- **WHEN** a clan admin or onboarding batch creates a member with login disabled and no email
- **THEN** the member is created and cannot use email/password sign-in

#### Scenario: Social-linked member has no local password

- **WHEN** a clan admin views or edits a member who signs in only with a social provider
- **THEN** the member has no local password to display, reset, or require changing

#### Scenario: Wizard-created members are non-admins

- **WHEN** the first-login wizard creates additional members
- **THEN** each created member has `is_admin` false regardless of assigned role

### Requirement: Password reset and unlock are safe

A clan admin MUST be able to reset a member's local password and clear account lockout. A temporary password, whether from a reset, signup, or onboarding, MUST go only to the member's verified email, force a password change on next login, and never appear in responses or logs. A social-only member with no local password MUST NOT receive a generated reset password.

#### Scenario: Reset password

- **WHEN** a clan admin resets a member with a local password and valid email
- **THEN** the member receives a temporary password by email and must change it at next sign-in

#### Scenario: Onboarding temporary password

- **WHEN** onboarding creates a login-enabled member without an admin-supplied password
- **THEN** the member receives a temporary password by email, must change it at next sign-in, and the password is absent from API responses and logs

#### Scenario: Reset a social-only member

- **WHEN** a clan admin resets a member who has no local password
- **THEN** the system rejects password reset without generating or mailing a password

#### Scenario: Reset without email

- **WHEN** a clan admin attempts to reset a password for a member with no email
- **THEN** the system rejects the reset without generating a password

#### Scenario: Unlock account

- **WHEN** a clan admin unlocks a locked member
- **THEN** failed-attempt state is cleared and the member can sign in again

## ADDED Requirements

### Requirement: Users manage social sign-in methods

The system SHALL let a signed-in user link and unlink supported social identities from Profile → Security. Linking MUST complete a verified provider flow for the current user. Unlinking MUST be rejected when it would leave the user with no local password and no linked provider.

#### Scenario: Link from Profile

- **WHEN** a signed-in user completes a verified provider flow from Profile → Security
- **THEN** the provider appears as an active sign-in method for that user

#### Scenario: Unlink a provider

- **WHEN** a signed-in user with another remaining sign-in method unlinks a provider
- **THEN** that provider no longer signs the user in

#### Scenario: Last method remains

- **WHEN** a signed-in user attempts to unlink their only remaining sign-in method
- **THEN** the system rejects the unlink

#### Scenario: Provider already linked elsewhere

- **WHEN** a Profile → Security link flow returns a provider subject already linked to another user
- **THEN** the system rejects the link and leaves both users unchanged
