# Spec Delta

## MODIFIED Requirements

### Requirement: Session is bound to one clan

A successful password, social, or token-based login SHALL bind the session to the authenticated user's clan. Every later API request MUST use that bound clan and MUST NOT trust a client-supplied clan identifier.

#### Scenario: Login binds the clan

- **WHEN** a member of clan `smiths` signs in successfully with a password or social provider
- **THEN** subsequent API requests are evaluated in the `smiths` clan context

#### Scenario: Conflicting URL slug is ignored

- **WHEN** a user signed into `smiths` opens a page under `/c/jones/...`
- **THEN** the system rejects or redirects the request instead of switching tenant context

#### Scenario: Membership mismatch is rejected

- **WHEN** a session's clan does not match the user's current clan
- **THEN** the session is treated as unauthenticated

## ADDED Requirements

### Requirement: Social identity resolves one tenant

The system SHALL resolve the tenant for a social callback from the linked user or pending social signup context. Provider profile fields and client-supplied clan identifiers MUST NOT select or switch tenant context.

#### Scenario: Linked user resolves the tenant

- **WHEN** a linked social identity authenticates successfully
- **THEN** the tenant is resolved from that user's clan

#### Scenario: Pending signup resolves no tenant

- **WHEN** an unmatched social identity has only a pending signup context
- **THEN** no authenticated clan session is issued until signup creates the clan and owner

#### Scenario: Provider profile cannot select a tenant

- **WHEN** a provider profile contains a clan name, domain, or identifier
- **THEN** the system ignores it for tenant resolution
