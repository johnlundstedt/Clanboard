# Spec Delta

## MODIFIED Requirements

### Requirement: Signup creates a clan and its first admin

The system SHALL allow an unauthenticated visitor to create a new clan by supplying a clan name, an admin display name, a billing email that becomes the owner's globally unique login email, and initial admin credentials. On success, the new clan and its first admin MUST be created together.

#### Scenario: Successful signup

- **WHEN** a visitor submits a valid, unused email and complete signup details
- **THEN** a clan is created without a public slug, a verified-pending billing identity is created, and one admin member uses the billing email as their login email

#### Scenario: Failed signup leaves no partial clan

- **WHEN** any part of signup fails after validation
- **THEN** the system leaves no accessible clan, user, or billing identity from that attempt

### Requirement: Invitations are clan-scoped

An admin SHALL be able to invite additional members into the admin's own clan. An invite token MUST identify only the clan that issued it and MUST NOT grant membership in any other clan.

#### Scenario: Valid invite acceptance

- **WHEN** an invited user accepts a valid token at `/invite?token=...`
- **THEN** the user becomes a member of the token's clan only

#### Scenario: Reused or foreign invite

- **WHEN** a user attempts to accept a used token or an email that already belongs to another clan
- **THEN** the system rejects the invitation

## ADDED Requirements

### Requirement: Owner login email is globally unique

The billing email submitted at signup SHALL become the owner's login username. The system MUST reject a signup whose normalized email already belongs to a login-capable user anywhere in the instance.

#### Scenario: Duplicate owner email

- **WHEN** a visitor signs up with an email already used by another login-capable user
- **THEN** the system rejects signup without creating a clan, billing identity, or user

#### Scenario: Owner signs in by email

- **WHEN** a verified owner signs in at `/login` with their billing email and password
- **THEN** the system authenticates the owner and opens their clan through the session

## REMOVED Requirements

### Requirement: Slugs are validated and unique

**Reason**: Login email is the globally unique human identifier and tenant context is derived from credentials or tokens, so a public clan slug is no longer needed.

**Migration**: Remove the slug field from signup and remove `clans.slug` and its unique index. Existing `/c/:slug/signup` URLs return 404; new clans are created only at `/signup`.
