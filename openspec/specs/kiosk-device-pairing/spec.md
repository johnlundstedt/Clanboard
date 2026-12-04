# kiosk-device-pairing Specification

## Purpose

Wall displays are provisioned with one-time pairing credentials and can be revoked remotely without changing kiosk capabilities or member-facing behavior.

## Requirements

### Requirement: Wall displays are clan-scoped devices

The system MUST let a clan admin add a named wall display. Adding a display MUST create a hidden kiosk user and a `kiosk_devices` record belonging to the admin's clan with status `pending`, a pairing-token hash, an expiry, and no paired session. The hidden kiosk user MUST NOT have a usable normal login password or an email login username. The first-login wizard MAY create one display through this same path; it MUST NOT introduce a separate device model or generic wall member.

#### Scenario: Admin adds a wall display

- **WHEN** a clan admin adds a display with a label
- **THEN** the system creates a pending device record scoped to the admin's clan and a hidden kiosk user bound to that device
- **AND** the system presents a pairing QR, pairing URL, and fallback code without exposing a password or email credential

#### Scenario: Device cannot be created in another clan

- **WHEN** an admin attempts to create or manage a device by an id from another clan
- **THEN** the system treats the device as not found

#### Scenario: Onboarding creates a wall display

- **WHEN** the owner chooses to add a wall display during first-login onboarding and supplies a label
- **THEN** the system creates one pending device for the owner's clan through the normal wall-display path and presents its QR, pairing URL, and fallback code in the wizard

#### Scenario: Onboarding skips the wall display

- **WHEN** the owner skips the wall-display step
- **THEN** no hidden kiosk user or device is created and onboarding still completes

#### Scenario: Invalid onboarding batch creates no display

- **WHEN** the owner requests a wall display but any member row is invalid
- **THEN** the batch is rejected and no hidden kiosk user or device is created

#### Scenario: Restricted clan cannot create an onboarding display

- **WHEN** the owner requests a wall display for a suspended, disabled, or read-only clan
- **THEN** onboarding is rejected before any members, completion timestamp, or device is written

### Requirement: Pairing credentials are one-time and short-lived

The QR code MUST encode the complete one-time pairing URL `/app/kiosk/pair?token=...`. The system MUST display that same URL as text and MUST also display a short fallback code that can be entered at `/app/kiosk/pair` as an equivalent representation of the same credential. Tokens MUST be hashed at rest, expire after a short TTL, be accepted at most once, and resolve their clan and device from the token itself. Verification attempts MUST be rate-limited.

#### Scenario: Tablet scans the QR

- **WHEN** an unpaired tablet opens the QR's one-time URL
- **THEN** the system resolves the token's clan and device, validates the unused unexpired credential, and proceeds to pairing

#### Scenario: Admin enters the fallback code

- **WHEN** a user enters the displayed short code at `/app/kiosk/pair`
- **THEN** the system accepts it as the same one-time credential and proceeds to pairing

#### Scenario: Credential is expired, reused, or from another clan

- **WHEN** a pairing credential has expired, has already been used, or no longer identifies a valid device
- **THEN** the system rejects it and shows a clear re-pairing instruction without creating a session

#### Scenario: Admin regenerates a pairing credential

- **WHEN** an admin regenerates the credential for a pending or paired display
- **THEN** the old credential is invalidated and a new QR, URL, and fallback code are shown
- **AND** the display keeps its current `pending` or `paired` status

#### Scenario: Pairing URL from before the move

- **WHEN** an unpaired tablet opens an unexpired pairing URL of the form `/kiosk/pair?token=...`
- **THEN** it is redirected to `/app/kiosk/pair?token=...` and the credential is accepted as if the new URL had been opened

### Requirement: Pairing creates a device-bound kiosk session

Successful pairing MUST mark the device `paired`, record the paired time, and issue a session containing `{userId, clanId, kioskDeviceId, exp}`. The session MUST redirect to `/app/kiosk`. Ordinary user sessions MUST NOT contain `kioskDeviceId`.

#### Scenario: Pending display pairs successfully

- **WHEN** a valid pairing credential is used for a pending display
- **THEN** the device becomes `paired` and the tablet receives a session bound to that device
- **AND** the tablet lands on the kiosk view at `/app/kiosk`

#### Scenario: Paired display reopens its kiosk URL

- **WHEN** a paired kiosk session opens `/app/kiosk`
- **THEN** the system loads the existing kiosk state without requiring another pairing credential

### Requirement: Kiosk sessions are revocable

Every authenticated kiosk request MUST validate that the session's device still exists in the same clan and has status `paired`, and MUST update `last_seen_at`. If the device is missing, revoked, or from another clan, the system MUST reject the request with `401`. The kiosk client MUST show an unpaired screen on that response, and ordinary sessions MUST remain valid.

#### Scenario: Admin revokes a paired display

- **WHEN** a clan admin revokes a paired display
- **THEN** the device status becomes `revoked`, the revoked time is recorded, and any session bound to it is rejected on its next authenticated request

#### Scenario: Tablet detects revocation

- **WHEN** a revoked kiosk session polls or loads kiosk data
- **THEN** the server returns `401` and the tablet shows an unpaired screen with instructions to ask an admin for a new pairing credential

#### Scenario: Revoked device pairs again

- **WHEN** an admin regenerates a credential for a revoked display or creates a replacement display
- **THEN** a successful pairing creates a new device-bound session and clears the unpaired state

### Requirement: Admins manage wall displays separately from members

The clan admin area MUST provide a wall-display management view that lists each display's label, status, paired time, and last-seen time, and supports add, rename, regenerate, and revoke actions. Wall displays MUST NOT be created through the generic member "wall" account type, and every management action MUST be audited with the acting admin, target device, and action. A display added during onboarding MUST appear in this same view with no additional conversion step.

#### Scenario: Admin reviews displays

- **WHEN** a clan admin opens Wall displays
- **THEN** the system shows only displays in that clan with their status, paired time, and last-seen time

#### Scenario: Admin renames a display

- **WHEN** a clan admin renames a display
- **THEN** the label changes without invalidating its pairing or session
- **AND** an audit entry records the actor and target device

#### Scenario: Onboarding display appears in Admin

- **WHEN** an owner who added a display during onboarding later opens Wall displays
- **THEN** the pending or paired display is listed and can be renamed, regenerated, or revoked like any other display

#### Scenario: Skipped display can be added later

- **WHEN** an owner who skipped the onboarding display step later opens Wall displays
- **THEN** the owner can add a display using the normal Admin action

### Requirement: Wall displays stay out of member-facing views

The hidden kiosk user MUST NOT appear in member pickers, admin member lists intended for people, or the kiosk sidebar's member switcher. Kiosk member switching and module behavior MUST otherwise remain unchanged.

#### Scenario: Kiosk sidebar loads members

- **WHEN** a paired kiosk loads members for its member switcher
- **THEN** the hidden kiosk user is absent and only selectable clan members are shown

#### Scenario: Admin opens member management

- **WHEN** a clan admin opens people-oriented member management
- **THEN** wall displays appear only in the Wall displays section

### Requirement: Pairing follows clan status rules

The system MUST NOT create, regenerate, or complete a pairing for a suspended or disabled clan. Revocation MUST remain available so admins or operators can remove a display while access is restricted.

#### Scenario: Pairing is attempted for a suspended clan

- **WHEN** a user opens a pairing URL for a suspended clan
- **THEN** the system rejects pairing and shows the status-appropriate notice

#### Scenario: Display is revoked while a clan is suspended

- **WHEN** an admin revokes a display for a suspended clan
- **THEN** the revocation succeeds and is audited
