# Spec Delta

## MODIFIED Requirements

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
