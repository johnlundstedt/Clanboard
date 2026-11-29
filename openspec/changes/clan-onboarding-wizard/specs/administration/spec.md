# Spec Delta

## MODIFIED Requirements

### Requirement: Clan admins can manage members

A clan admin SHALL add, edit, and remove members and set role, admin flag, login state, email, password, and module overrides. Login emails MUST be globally unique; non-login members MAY have no email. Wall displays remain devices. The owner-only first-login wizard creates members by the same rules and MUST NOT grant admin rights.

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

- **WHEN** a clan admin or onboarding batch assigns a member an email already used by another user anywhere in the instance
- **THEN** the system rejects the change or batch without modifying either user

#### Scenario: Non-login member has no email

- **WHEN** a clan admin or onboarding batch creates a member with login disabled and no email
- **THEN** the member is created and cannot use email/password sign-in

#### Scenario: Wizard-created members are non-admins

- **WHEN** the first-login wizard creates additional members
- **THEN** each created member has `is_admin` false regardless of assigned role

### Requirement: Password reset and unlock are safe

A clan admin MUST be able to reset a member's password and clear account lockout. The system MUST deliver a temporary password only to the member's verified login email, force a password change on next login, and avoid exposing the temporary password in responses or logs. Temporary passwords generated for the signup owner and for onboarding-created members SHALL follow the same delivery and forced-change rules.

#### Scenario: Reset password

- **WHEN** a clan admin resets a member with a valid email
- **THEN** the member receives a temporary password by email and must change it at next sign-in

#### Scenario: Onboarding temporary password

- **WHEN** onboarding creates a login-enabled member without an admin-supplied password
- **THEN** the member receives a temporary password by email, must change it at next sign-in, and the password is absent from API responses and logs

#### Scenario: Reset without email

- **WHEN** a clan admin attempts to reset a password for a member with no email
- **THEN** the system rejects the reset without generating a password

#### Scenario: Unlock account

- **WHEN** a clan admin unlocks a locked member
- **THEN** failed-attempt state is cleared and the member can sign in again

## ADDED Requirements

### Requirement: First-login wizard collects the initial clan members

After a new owner changes their temporary password, the system SHALL offer the owner a wizard that prefills the existing owner identity and collects any additional clan members. The owner row's name, email, role, and admin status MUST be locked in the wizard. Additional rows MUST accept a name, one of the seeded family roles `Parent`, `Older Kids`, or `Younger Kids`, a login toggle, an email when login is enabled, and an optional birthday in `YYYY-MM-DD` form.

#### Scenario: Owner is prefilled and locked

- **WHEN** the owner opens the wizard after forced password change
- **THEN** the owner appears as the first row with identity fields displayed as locked and not submitted as a new member

#### Scenario: Seeded roles are offered

- **WHEN** the owner opens the member-role selector
- **THEN** only `Parent`, `Older Kids`, and `Younger Kids` are offered, excluding `Kiosk` and custom roles

#### Scenario: Login-disabled member

- **WHEN** an additional member is created with login disabled
- **THEN** the member has no login email, no password, and cannot sign in

#### Scenario: Owner email cannot be reused

- **WHEN** an additional row uses the owner's normalized email
- **THEN** the system rejects the batch without creating the row

#### Scenario: Login rows require configured email delivery

- **WHEN** an additional row enables login while email sending is not configured
- **THEN** the system rejects the batch with a row-level email error before creating any member

### Requirement: Onboarding member creation is batched and reports delivery failures

The system SHALL validate the entire onboarding member set before writing and MUST create all additional members in one transaction or D1 batch. Invalid or duplicate rows MUST block creation and return row-level errors. Welcome and temporary-password emails MUST be sent only after the database commit. Email delivery failure MUST NOT roll back created accounts, MUST NOT expose temporary passwords, and MUST be reported so the owner can use existing Admin resend/reset controls.

#### Scenario: Valid batch commits

- **WHEN** the owner finishes onboarding with valid additional members
- **THEN** all members are created together and onboarding completes

#### Scenario: Invalid batch creates nothing

- **WHEN** any submitted row has an invalid name, birthday, role, email, duplicate global email, or missing login email
- **THEN** the system returns a row-level error and creates no onboarding members

#### Scenario: Partial email failure

- **WHEN** the member batch commits but one welcome/password email fails
- **THEN** the accounts remain, onboarding completes, the affected recipient is reported, and no temporary password is returned

#### Scenario: Retrying delivery later

- **WHEN** the owner uses Admin password reset for a member whose onboarding email failed
- **THEN** a fresh temporary password is mailed and forced password change remains enabled

### Requirement: Onboarding completion is persisted and owner-only

The system SHALL persist onboarding completion on the clan and expose an onboarding-required signal only to the current owner while the completion timestamp is null. Both Finish and Skip MUST mark onboarding complete. Existing clans at migration time MUST be treated as already complete.

#### Scenario: Resume after reload

- **WHEN** an incomplete owner reloads the app after forced password change
- **THEN** the wizard is shown again

#### Scenario: Finish or skip completes

- **WHEN** the owner finishes with members and an optional display or skips the optional display step
- **THEN** `onboarding_completed_at` is set and the normal app opens

#### Scenario: Non-owner is not prompted

- **WHEN** a member or non-owner admin loads the app
- **THEN** the onboarding wizard is not shown

#### Scenario: Non-owner cannot complete onboarding

- **WHEN** a member, non-owner admin, or read-only impersonation session calls the onboarding completion API
- **THEN** the request is rejected and no members or completion timestamp are written

#### Scenario: Legacy clans are exempt

- **WHEN** a clan that existed before deployment loads after migration
- **THEN** the wizard is not shown because its completion timestamp was backfilled
