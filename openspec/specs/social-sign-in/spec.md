# social-sign-in Specification

## Purpose

Social sign-in lets end-consumers use Google or personal Microsoft accounts to sign in, link an existing Clanboard identity, or create a new clan without passwords.

## Requirements

### Requirement: Consumer social providers are available

The system SHALL offer Google and personal Microsoft account sign-in on login and signup surfaces. A successful provider choice SHALL return to the application with a session, an explicit linking context, or a pending social signup context.

#### Scenario: Google sign-in is offered

- **WHEN** a visitor opens the login or signup screen
- **THEN** a Google sign-in option is available

#### Scenario: Personal Microsoft sign-in is offered

- **WHEN** a visitor opens the login or signup screen
- **THEN** a personal Microsoft account sign-in option is available

#### Scenario: Provider configuration is unavailable

- **WHEN** a provider's server configuration is missing or invalid
- **THEN** the provider cannot complete sign-in and no identity, user, or session is created

### Requirement: Authorization callbacks are bound to the initiating browser

The system SHALL reject an authorization callback that lacks valid, unguessable, short-lived authorization state bound to the initiating browser and, where supported, a matching PKCE verifier. Reused, expired, or mismatched state MUST NOT create or link an identity.

#### Scenario: Valid callback

- **WHEN** a provider returns to the application with matching authorization state and verifier
- **THEN** the system proceeds with identity verification

#### Scenario: Missing or mismatched state

- **WHEN** a callback has no authorization state or state that does not match the browser
- **THEN** the system rejects the callback without creating a session or identity

#### Scenario: Reused authorization state

- **WHEN** a callback replays authorization state that was already consumed
- **THEN** the system rejects the callback

### Requirement: Provider identities require verified email and stable subject

The system SHALL accept a provider identity only when the provider supplies a stable subject identifier and a verified email address. An unverified, missing, or rejected email MUST NOT create, link, or authenticate a user.

#### Scenario: Verified identity is accepted

- **WHEN** a provider returns a stable subject and verified email
- **THEN** the identity may be used for sign-in, linking, or signup

#### Scenario: Unverified email is rejected

- **WHEN** a provider response does not confirm that the email is verified
- **THEN** the system rejects the sign-in without creating or linking an identity

#### Scenario: Subject is missing

- **WHEN** a provider response lacks a stable subject identifier
- **THEN** the system rejects the sign-in without creating or linking an identity

### Requirement: Verified email auto-links to one eligible user

The system SHALL auto-link a verified provider email to exactly one eligible existing login user and issue that user a session. Ambiguous, ineligible, already-linked, or unmatched identities MUST NOT be silently attached to another account.

#### Scenario: Verified email matches one eligible user

- **WHEN** a verified provider email matches exactly one eligible existing login user
- **THEN** the system links the provider identity to that user and signs them in

#### Scenario: Verified email has no match

- **WHEN** a verified provider email matches no existing login user
- **THEN** the system starts pending social signup or an explicit authenticated linking flow

#### Scenario: Email matches an ineligible user

- **WHEN** a verified provider email matches a disabled, locked, kiosk, system, operator, or impersonated account
- **THEN** the system rejects sign-in without creating a session

#### Scenario: Identity belongs to another user

- **WHEN** the provider subject is already linked to a different Clanboard user
- **THEN** the system rejects linking and does not sign in

### Requirement: Explicit linking is authenticated

The system SHALL allow a social identity to be linked to an existing user only from an authenticated Profile → Security flow. The linked identity MUST belong to the current user and their current clan.

#### Scenario: Authenticated user links a provider

- **WHEN** a signed-in user completes a verified provider flow from Profile → Security
- **THEN** the provider identity is linked to that user

#### Scenario: Unauthenticated linking is rejected

- **WHEN** an unauthenticated visitor attempts to use the explicit linking flow
- **THEN** the system rejects the request without linking an identity

#### Scenario: Provider email does not match current user

- **WHEN** an authenticated user completes a provider flow with a verified email that differs from their login email
- **THEN** the system links the identity only if the explicit flow was authenticated as that user

### Requirement: Last sign-in method cannot be unlinked

The system SHALL allow unlinking from Profile → Security but MUST reject an unlink that would leave the user with neither a local password nor any linked social provider.

#### Scenario: Unlink with another provider remaining

- **WHEN** a user with two linked providers unlinks one provider
- **THEN** the remaining provider continues to sign the user in

#### Scenario: Unlink with a local password remaining

- **WHEN** a passwordless user with one provider adds a local password and then unlinks the provider
- **THEN** the unlink succeeds and the password continues to sign the user in

#### Scenario: Unlink last sign-in method

- **WHEN** a passwordless user attempts to unlink their only provider
- **THEN** the system rejects the unlink and explains that another sign-in method is required

### Requirement: Social users are passwordless by default

The system SHALL create social users without a temporary password and MUST NOT require a forced password change for social sign-in. A social user MAY add a local password later from Profile → Security.

#### Scenario: Social-created user signs in

- **WHEN** a social-created user signs in with their linked provider
- **THEN** no temporary password email is sent and no forced password-change screen is shown

#### Scenario: Social user adds a password

- **WHEN** a social user chooses to add a local password from Profile → Security
- **THEN** the password becomes an additional sign-in method

#### Scenario: Social user resets a password

- **WHEN** a social user with no local password requests a password reset
- **THEN** the system does not generate a password or claim that a reset email was sent

### Requirement: Social signup completes before clan creation

The system SHALL hold an unmatched verified provider identity in a pending signup context, collect clan name and admin display name, and then create the clan, billing identity, owner, defaults, and roles atomically. Social signup MUST NOT send a temporary-password email or require email delivery configuration.

#### Scenario: Pending social signup is completed

- **WHEN** an unmatched verified provider user confirms valid clan and admin names
- **THEN** a clan, pending billing identity, owner, defaults, and roles are created together

#### Scenario: Pending social signup is abandoned

- **WHEN** a visitor does not complete the pending social signup form
- **THEN** no clan, billing identity, user, or session is created

#### Scenario: Social signup fails validation

- **WHEN** any part of social signup fails validation or persistence
- **THEN** the system leaves no accessible clan, user, or billing identity from that attempt

#### Scenario: Trial email is already used

- **WHEN** a social signup uses a billing email that already consumed a free trial
- **THEN** the system rejects the new trial and offers the existing paid checkout path

### Requirement: First social owner sign-in activates the clan

The system SHALL treat a verified provider email from the owner as proof of billing-email control. The first successful owner social sign-in MUST mark the billing identity verified, start the trial, set billing status to `trialing`, and issue a session without resetting activation on later sign-ins.

#### Scenario: New social owner signs in

- **WHEN** the owner of a pending social-signup clan signs in with the linked provider
- **THEN** the billing identity becomes verified, a fresh trial starts, and the clan becomes writable

#### Scenario: Active social owner signs in again

- **WHEN** an already activated owner signs in with the same provider
- **THEN** existing verified status and trial dates remain unchanged

#### Scenario: Non-owner social sign-in cannot activate

- **WHEN** a non-owner member signs in with a social provider before owner activation
- **THEN** the system does not mark the billing identity verified or start a trial

### Requirement: Social sessions are tenant-bound

The system SHALL issue the same clan-bound session used by password login after a successful social authentication. A session MUST NOT switch tenant context based on a client-supplied clan identifier.

#### Scenario: Social login binds the clan

- **WHEN** a linked user signs in with a social provider
- **THEN** subsequent API requests are evaluated in that user's clan context

#### Scenario: Conflicting tenant context is ignored

- **WHEN** a social callback or linked identity claims a different clan than the user record
- **THEN** the system rejects or redirects the request instead of switching tenant context

### Requirement: Social identity actions are controlled and audited

The system SHALL rate-limit social authorization, callback, link, and unlink requests and SHALL audit successful link and unlink actions with actor, target user, clan, provider, and time.

#### Scenario: Excessive social attempts are rejected

- **WHEN** a client exceeds the configured social-auth rate limit
- **THEN** further attempts are temporarily rejected

#### Scenario: Link is audited

- **WHEN** a user links a social identity
- **THEN** an audit entry records the actor, target user, clan, provider, and time

#### Scenario: Unlink is audited

- **WHEN** a user unlinks a social identity
- **THEN** an audit entry records the actor, target user, clan, provider, and time
