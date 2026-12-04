# Spec Delta

## MODIFIED Requirements

### Requirement: Trial expiry uses the read-only gate

When a trial ends without a successful subscription, the clan SHALL enter the same read-only behavior as suspension and display an upgrade path. Data MUST remain available and exportable. Trial expiry applies only after a trial has started; a verified-pending new clan has no running trial until the owner's first successful login.

#### Scenario: Trial expires

- **WHEN** a trial reaches its end without payment
- **THEN** the clan becomes read-only with an upgrade banner

#### Scenario: Pending clan has no running trial

- **WHEN** signup completes but the owner has not signed in with the temporary password
- **THEN** the billing identity has no trial end date and no trial-expiry read-only state is applied

#### Scenario: Upgrade after expiry

- **WHEN** the clan admin completes checkout after trial expiry
- **THEN** full read-write access is restored

### Requirement: Operational and billing status are independent

Billing status changes MUST NOT silently change operational status except for the explicit trial-expiry transition. First-login activation of a new clan sets billing status to `trialing` only when the clan is still in its initial trialing state; it MUST NOT overwrite an active, past-due, or canceled paid status.

#### Scenario: Payment becomes past due

- **WHEN** a subscription payment fails
- **THEN** billing status becomes past due while operational status remains active

#### Scenario: Support suspension with active billing

- **WHEN** an operator suspends a paid clan for support reasons
- **THEN** billing status remains active

#### Scenario: Activation preserves paid status

- **WHEN** a verified-pending identity is activated for a clan whose billing status is no longer `trialing`
- **THEN** the verified timestamp is set but the existing billing status is preserved

## ADDED Requirements

### Requirement: First login activates and unlocks a new clan

The system SHALL keep newly created clans non-writable until the owner proves control of the billing email by signing in with the mailed temporary password. That first successful login MUST atomically verify the billing identity, start the configured trial window, and restore normal write access. No verification-link prompt or verification resend path SHALL remain.

#### Scenario: First owner login activates the clan

- **WHEN** the owner signs in with the mailed temporary password for a verified-pending clan
- **THEN** the identity is verified, trial dates are set, billing status becomes `trialing` when it was still trialing, and domain writes are allowed

#### Scenario: Failed login does not unlock

- **WHEN** the owner submits an incorrect temporary password
- **THEN** the identity remains unverified, the trial does not start, and domain writes remain blocked

#### Scenario: Session follows activation

- **WHEN** activation succeeds
- **THEN** the client receives a session and the forced password-change screen appears before onboarding or normal app screens

### Requirement: Pending clans are migrated to verified state

At deployment, the system SHALL convert all pre-existing verified-pending billing identities to verified state because their verification path is being removed. Missing trial dates MUST be seeded from deployment time using configured `trial_days`; existing trial dates MUST be preserved. All pre-existing clans MUST be marked onboarding-complete so the new wizard is not applied retroactively.

#### Scenario: Pending clan upgrade

- **WHEN** a deployment upgrade finds a verified-pending identity with no trial dates
- **THEN** the identity becomes verified and receives a fresh trial starting at deployment time

#### Scenario: Existing trial is preserved

- **WHEN** a deployment upgrade finds a verified identity with existing trial dates
- **THEN** those trial dates remain unchanged

#### Scenario: Legacy clan avoids onboarding

- **WHEN** a deployment upgrade processes any existing clan
- **THEN** its onboarding completion timestamp is set
