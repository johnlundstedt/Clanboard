# self-service-signup Specification

## Purpose

Defines public clan creation, first-admin setup, email verification, and trial eligibility rules for new self-service customers.

## Requirements

### Requirement: Signup creates a clan and its first admin

The system SHALL allow an unauthenticated visitor to create a new clan by supplying a clan name, unique slug, billing email, and initial admin credentials. On success, the new clan and its first admin MUST be created together.

#### Scenario: Successful signup

- **WHEN** a visitor submits a valid, unused slug and complete signup details
- **THEN** a clan is created with that slug, a verified-pending billing identity, and one admin member for the clan

#### Scenario: Failed signup leaves no partial clan

- **WHEN** any part of signup fails after validation
- **THEN** the system leaves no accessible clan, user, or billing identity from that attempt

### Requirement: Slugs are validated and unique

The system SHALL accept only valid canonical slugs and MUST reject a slug already used by another clan.

#### Scenario: Invalid slug

- **WHEN** a signup submits a slug with unsupported characters or reserved routing meaning
- **THEN** the system rejects signup with an actionable validation message

#### Scenario: Taken slug

- **WHEN** a signup submits a slug that already exists
- **THEN** the system rejects signup without creating a user or billing identity

### Requirement: Email verification gates full access

A new clan SHALL require verification of its billing email before full write access or trial start. The system MUST send a verification link and MUST allow resending it.

#### Scenario: Unverified clan is limited

- **WHEN** a signup completes but the billing email is not yet verified
- **THEN** the clan can be accessed only in a limited state with a verification prompt and no domain writes

#### Scenario: Verification completes

- **WHEN** the owner opens a valid, unexpired verification link
- **THEN** the billing email becomes verified and the 30-day trial starts

#### Scenario: Resend verification

- **WHEN** an unverified owner requests another verification email
- **THEN** the system sends a fresh link and invalidates the previous link

### Requirement: One trial per billing email

The system SHALL allow at most one free trial per normalized billing email across the instance. A second signup with the same email MUST NOT receive another trial.

#### Scenario: Repeat email signup

- **WHEN** a visitor signs up with an email that already completed a trial
- **THEN** the system offers paid checkout instead of starting a new trial

#### Scenario: Different email signup

- **WHEN** a visitor signs up with a new normalized billing email
- **THEN** the system creates a clan eligible for its own trial

### Requirement: Signup is abuse-resistant

The system SHALL rate-limit signup and verification requests and MUST reject automated abuse according to hosted deployment policy.

#### Scenario: Repeated failed signups

- **WHEN** a client submits signup attempts beyond the configured limit
- **THEN** further attempts are temporarily rejected

#### Scenario: Captcha requirement

- **WHEN** hosted signup policy requires a captcha and none is supplied or valid
- **THEN** the system rejects signup

### Requirement: Invitations are clan-scoped

An admin SHALL be able to invite additional members into the admin's own clan. An invite token MUST NOT grant membership in any other clan.

#### Scenario: Valid invite acceptance

- **WHEN** an invited user accepts a valid token for clan `smiths`
- **THEN** the user becomes a member of `smiths` only

#### Scenario: Reused or foreign invite

- **WHEN** a user attempts to accept a used token or a token from a clan they are not invited to
- **THEN** the system rejects the invitation
