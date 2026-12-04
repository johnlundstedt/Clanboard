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

### Requirement: Clan admins manage wall displays as devices

A clan admin SHALL be able to add, rename, regenerate credentials for, and revoke wall displays in a dedicated admin section. Display management follows `kiosk-device-pairing`; wall displays are not ordinary members and every management action is audited.

#### Scenario: Manage a wall display

- **WHEN** a clan admin adds, renames, regenerates credentials for, or revokes a wall display
- **THEN** the action affects only a device in the admin's clan and writes an audit entry with the actor and target device

#### Scenario: Foreign display is not manageable

- **WHEN** a clan admin targets a display from another clan
- **THEN** the system reports the display as not found and writes no management audit entry for it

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

### Requirement: Operators can manage the clan portfolio

An instance operator SHALL be able to search and inspect clans, view owner and plan information, set default pricing, override per-clan pricing, change operational status, adjust quotas, and add support notes. Operator search SHALL support clan name, owner email, login email, and status.

#### Scenario: Find a clan

- **WHEN** an operator searches by clan name, owner email, login email, or status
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

### Requirement: Clan admins rename the clan in Basic Settings

A clan SHALL have exactly one display name. Admin → Basic Settings SHALL show that name in its "Clan name" field and let a clan admin change it. Saving MUST trim the value, reject an empty name, limit it to 80 characters, apply content moderation, and change only the admin's own clan.

#### Scenario: Signup name appears in Basic Settings

- **WHEN** a visitor signs up with the clan name "The Frasers" and the new admin opens Admin → Basic Settings
- **THEN** the "Clan name" field contains "The Frasers"

#### Scenario: Admin renames the clan

- **WHEN** a clan admin changes "Clan name" to "Fraser Clan" in Basic Settings and saves
- **THEN** the clan's name is "Fraser Clan" for every member, including after reload and after a server restart

#### Scenario: Empty name is rejected

- **WHEN** a clan admin saves Basic Settings with a blank "Clan name"
- **THEN** the save is rejected with a validation error and the clan keeps its previous name

#### Scenario: Disallowed name is rejected

- **WHEN** a clan admin saves a clan name that content moderation blocks
- **THEN** the save is rejected with the moderation error and the clan keeps its previous name

#### Scenario: Rename stays in the admin's clan

- **WHEN** an admin of clan `smiths` renames their clan
- **THEN** no other clan's name changes

#### Scenario: Non-admin cannot rename

- **WHEN** a member without admin access attempts to change the clan name
- **THEN** the request is denied and the name is unchanged

### Requirement: One clan name is shown everywhere

Every place that displays a clan's name SHALL show the single stored clan name exactly as entered, without adding words such as "Clan". This includes the app header, kiosk header, dashboard and tasks headings, operator portal, and invitation emails.

#### Scenario: Header shows the Basic Settings name

- **WHEN** a clan admin sets "Clan name" to "Fraser" and any member of that clan signs in
- **THEN** the app header shows "Fraser" beneath the member's name

#### Scenario: Surfaces agree after a rename

- **WHEN** a clan admin renames the clan
- **THEN** the dashboard heading, tasks heading, kiosk header, operator portal, and new invitation emails all use the new name

#### Scenario: No duplicated suffix

- **WHEN** the clan name is "Smith Clan"
- **THEN** the dashboard heading shows "Smith Clan" and not "Smith Clan Clan"
