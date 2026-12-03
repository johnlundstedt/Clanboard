# Spec Delta

## MODIFIED Requirements

### Requirement: Signup creates a clan and its first admin

The system SHALL let an unauthenticated visitor create a clan with a clan name, billing email, and admin display name, with no password field. Before writing, it MUST pass abuse checks, require configured email delivery, enforce one trial per email, and reject duplicate login emails. On success it MUST create the clan, pending billing identity, first admin, defaults, and roles; mail a generated temporary password; and open no session.

#### Scenario: Successful signup

- **WHEN** a visitor submits a valid, unused email and complete signup details with email delivery configured
- **THEN** a clan is created without a public slug, a verified-pending billing identity is created, and one admin member uses the billing email as their login email with a generated temporary password

#### Scenario: No session after signup

- **WHEN** signup succeeds
- **THEN** the client shows a check-email state and the visitor must sign in with the mailed temporary password before entering the app

#### Scenario: Email delivery unavailable

- **WHEN** email sending is not configured at signup
- **THEN** the system rejects signup with a setup error and creates no clan, billing identity, user, or password

#### Scenario: Failed signup leaves no partial clan

- **WHEN** any part of signup fails after validation
- **THEN** the system leaves no accessible clan, user, billing identity, module, or role from that attempt

#### Scenario: Duplicate owner email

- **WHEN** a visitor signs up with an email already used by another login-capable user
- **THEN** the system rejects signup without creating a clan, billing identity, or user

### Requirement: Signup is abuse-resistant

The system SHALL rate-limit and captcha-protect signup before any database write. Verification-specific requests are no longer part of signup because verification links are removed.

#### Scenario: Repeated failed signups

- **WHEN** a client submits signup attempts beyond the configured limit
- **THEN** further attempts are temporarily rejected before any clan is created

#### Scenario: Captcha requirement

- **WHEN** hosted signup policy requires a captcha and none is supplied or valid
- **THEN** the system rejects signup before any database write

#### Scenario: No verification resend surface

- **WHEN** a client requests a verification resend endpoint
- **THEN** the request is not accepted because no verification resend route exists

## REMOVED Requirements

### Requirement: Email verification gates full access

**Reason**: Email verification links are replaced by delivery of a temporary password. First successful owner login proves control of the email and activates the clan.

**Migration**: At deploy, existing unverified billing identities are marked verified; missing trial dates are seeded from deployment time using configured `trial_days`, and verification token fields and endpoints are removed.

## ADDED Requirements

### Requirement: First login activates a new clan

The system SHALL treat the first successful login by the owner with the generated temporary password as proof of billing-email control. On that login, the system MUST mark the billing identity verified, set the trial start and end, set billing status to `trialing`, and issue a session. The system MUST NOT reset trial dates on later logins or allow a non-owner login to activate a clan.

#### Scenario: Unverified owner signs in

- **WHEN** the owner submits the mailed temporary password for a verified-pending clan
- **THEN** the billing identity becomes verified, a fresh trial starts, the clan is writable, and an authenticated session is issued

#### Scenario: Password change follows activation

- **WHEN** activation succeeds with a temporary password
- **THEN** the authenticated client requires the owner to choose a permanent password before showing onboarding or normal app screens

#### Scenario: Incorrect temporary password

- **WHEN** a visitor submits an incorrect password for a verified-pending clan
- **THEN** the clan remains unverified, no trial is started, and no session is issued

#### Scenario: Already active clan signs in

- **WHEN** an owner signs in after the clan was already activated
- **THEN** the existing verified status and trial dates remain unchanged

#### Scenario: Non-owner sign-in cannot activate

- **WHEN** a non-owner member signs in before the owner has activated the clan
- **THEN** the system does not mark the billing identity verified or start a trial
