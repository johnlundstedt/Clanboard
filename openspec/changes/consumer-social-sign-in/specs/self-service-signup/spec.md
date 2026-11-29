# Spec Delta

## MODIFIED Requirements

### Requirement: Signup creates a clan and its first admin

The system SHALL let an unauthenticated visitor create a clan through email signup or a verified social provider flow. Email signup SHALL collect clan name, billing email, and admin display name and mail a temporary password. Social signup SHALL collect clan and admin names after provider verification and MUST NOT create a local password or send a temporary-password email. On success, the clan, pending billing identity, first admin, defaults, and roles MUST be created together.

#### Scenario: Successful signup

- **WHEN** a visitor submits valid email signup details with email delivery configured
- **THEN** a clan, pending billing identity, and one admin with a generated temporary password are created together

#### Scenario: Successful social signup

- **WHEN** an unmatched verified provider user confirms valid clan and admin names
- **THEN** a clan, pending billing identity, and one passwordless admin linked to that provider are created together

#### Scenario: No session after email signup

- **WHEN** email signup succeeds
- **THEN** the client shows a check-email state and the visitor must sign in before entering the app

#### Scenario: No session before social signup completion

- **WHEN** a verified social provider has no matching user and the signup form has not been completed
- **THEN** no clan, billing identity, or authenticated session is created

#### Scenario: Failed signup leaves no partial clan

- **WHEN** any part of signup fails after validation
- **THEN** the system leaves no accessible clan, user, billing identity, module, or role from that attempt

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
