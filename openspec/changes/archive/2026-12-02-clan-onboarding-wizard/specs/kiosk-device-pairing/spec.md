# Spec Delta

## MODIFIED Requirements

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
