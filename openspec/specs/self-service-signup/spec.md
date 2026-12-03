# self-service-signup Specification

## Purpose

Defines public clan creation, first-admin setup, email verification, and trial eligibility rules for new self-service customers.

## Requirements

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

### Requirement: One trial per billing email

The system SHALL allow at most one free trial per normalized billing email across the instance. A second signup with the same email MUST NOT receive another trial.

#### Scenario: Repeat email signup

- **WHEN** a visitor signs up with an email that already completed a trial
- **THEN** the system offers paid checkout instead of starting a new trial

#### Scenario: Different email signup

- **WHEN** a visitor signs up with a new normalized billing email
- **THEN** the system creates a clan eligible for its own trial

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

### Requirement: Invitations are clan-scoped

An admin SHALL be able to invite additional members into the admin's own clan. An invite token MUST identify only the clan that issued it and MUST NOT grant membership in any other clan. Invitations SHALL be accepted at `/app/invite?token=...`.

#### Scenario: Valid invite acceptance

- **WHEN** an invited user accepts a valid token at `/app/invite?token=...`
- **THEN** the user becomes a member of the token's clan only

#### Scenario: Invitation link from before the move

- **WHEN** an invited user opens a valid token at `/invite?token=...`
- **THEN** they are redirected to `/app/invite?token=...` and can accept the invitation there

#### Scenario: Reused or foreign invite

- **WHEN** a user attempts to accept a used token or an email that already belongs to another clan
- **THEN** the system rejects the invitation

### Requirement: Owner login email is globally unique

The billing email submitted at signup SHALL become the owner's login username. The system MUST reject a signup whose normalized email already belongs to a login-capable user anywhere in the instance.

#### Scenario: Duplicate owner email

- **WHEN** a visitor signs up with an email already used by another login-capable user
- **THEN** the system rejects signup without creating a clan, billing identity, or user

#### Scenario: Owner signs in by email

- **WHEN** a verified owner signs in at `/app/login` with their billing email and password
- **THEN** the system authenticates the owner and opens their clan through the session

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
