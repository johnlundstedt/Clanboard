# Spec Delta

## MODIFIED Requirements

### Requirement: Signup creates a clan and its first admin

The system SHALL let an unauthenticated visitor create a clan by email signup (clan name, billing email, admin display name; no password field; a temporary password is mailed) or by a verified social provider (clan and admin names; no local password or email). Signup MUST pass abuse checks, enforce one trial per email, and reject duplicate login emails. On success the clan, pending billing identity, first admin, defaults, and roles MUST be created together, with no session opened.

#### Scenario: Successful signup

- **WHEN** a visitor submits a valid, unused email and complete signup details with email delivery configured
- **THEN** a clan is created without a public slug, a verified-pending billing identity is created, and one admin member uses the billing email as their login email with a generated temporary password

#### Scenario: Successful social signup

- **WHEN** an unmatched verified provider user confirms valid clan and admin names
- **THEN** a clan, pending billing identity, and one passwordless admin linked to that provider are created together

#### Scenario: No session after signup

- **WHEN** email signup succeeds
- **THEN** the client shows a check-email state and the visitor must sign in with the mailed temporary password before entering the app

#### Scenario: No session before social signup completion

- **WHEN** a verified social provider has no matching user and the signup form has not been completed
- **THEN** no clan, billing identity, or authenticated session is created

#### Scenario: Email delivery unavailable

- **WHEN** email sending is not configured at email signup
- **THEN** the system rejects signup with a setup error and creates no clan, billing identity, user, or password

#### Scenario: Failed signup leaves no partial clan

- **WHEN** any part of signup fails after validation
- **THEN** the system leaves no accessible clan, user, billing identity, module, or role from that attempt

#### Scenario: Duplicate owner email

- **WHEN** a visitor signs up with an email already used by another login-capable user
- **THEN** the system rejects signup without creating a clan, billing identity, or user

### Requirement: Signup is abuse-resistant

The system SHALL rate-limit and captcha-protect signup before any database write and SHALL rate-limit social authorization, callback, and pending signup completion requests. Verification-specific requests are no longer part of signup because verification links are removed.

#### Scenario: Repeated failed signups

- **WHEN** a client submits signup attempts beyond the configured limit
- **THEN** further attempts are temporarily rejected before any clan is created

#### Scenario: Captcha requirement

- **WHEN** hosted signup policy requires a captcha and none is supplied or valid
- **THEN** the system rejects signup before any database write

#### Scenario: Excessive social signup attempts

- **WHEN** a client exceeds the configured social authorization or callback rate limit
- **THEN** further social signup attempts are temporarily rejected

#### Scenario: No verification resend surface

- **WHEN** a client requests a verification resend endpoint
- **THEN** the request is not accepted because no verification resend route exists

## ADDED Requirements

### Requirement: Social signup uses a verified provider email

The system SHALL use the provider-verified email as the billing email and owner login email for social signup. That email MUST pass duplicate-login and trial-eligibility checks before any clan is created.

#### Scenario: Verified email becomes owner identity

- **WHEN** a social signup completes with a verified provider email
- **THEN** that normalized email becomes the billing identity email and the owner's login email

#### Scenario: Duplicate owner email is rejected

- **WHEN** a social signup email already belongs to another login-capable user
- **THEN** the system rejects social signup without creating a clan, billing identity, or user

#### Scenario: Trial email already used

- **WHEN** a social signup email already completed a free trial
- **THEN** the system rejects the new trial and offers the paid checkout path

### Requirement: Social signup does not require email delivery

The system SHALL allow social signup when email delivery is not configured because the provider has already verified the owner's email. No welcome, verification, or temporary-password email SHALL be sent for social signup.

#### Scenario: Social signup without Resend

- **WHEN** email delivery is not configured and a verified social user completes signup
- **THEN** the clan and passwordless owner are created successfully

#### Scenario: No temporary-password email

- **WHEN** a social signup completes
- **THEN** no temporary password is generated, mailed, logged, or returned
