# Spec Delta

## MODIFIED Requirements

### Requirement: Login email identifies the tenant

The system SHALL resolve the tenant from the globally unique email used at sign-in. A signed-in browser MUST open the application from a slugless entry path using the session's clan.

#### Scenario: Email login opens the app

- **WHEN** a user signs in with a globally unique email and valid password
- **THEN** the session is bound to that user's clan and the app opens at `/app`

#### Scenario: Unknown email is rejected

- **WHEN** a user signs in with an email that has no login-capable account
- **THEN** the system rejects sign-in without revealing whether the email exists

### Requirement: Entry tokens identify their clan

Unauthenticated entry tokens MUST carry enough server-side state to identify their clan without a URL tenant identifier. Invitation, verification, and kiosk pairing flows MUST NOT require a client-supplied clan slug.

#### Scenario: Invitation token opens its clan

- **WHEN** an invited user opens `/app/invite?token=...` with a valid token
- **THEN** the invitation's clan is used for acceptance

#### Scenario: Pairing token opens its clan

- **WHEN** an unpaired wall display opens `/app/kiosk/pair?token=...` with a valid token
- **THEN** the pairing token's clan and device are used for pairing

#### Scenario: Foreign or stale token is rejected

- **WHEN** a token has expired, was already used, or no longer identifies a valid clan resource
- **THEN** the system rejects the entry without creating a session
