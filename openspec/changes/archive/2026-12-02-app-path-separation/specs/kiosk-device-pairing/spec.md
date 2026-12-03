# Spec Delta

## MODIFIED Requirements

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
