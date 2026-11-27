# stripe-billing Specification

## Purpose

Defines subscription pricing, payment lifecycle, provider webhook behavior, and operator billing controls for clans.

## Requirements

### Requirement: Default pricing applies to new clans

The system SHALL maintain a default monthly price, yearly price, and currency used when a new clan is created. Changing the default MUST NOT change existing clans' prices.

#### Scenario: New clan uses current default

- **WHEN** a new clan completes signup
- **THEN** its effective prices match the current default prices

#### Scenario: Default price changes

- **WHEN** an operator changes the default prices
- **THEN** future clans use the new prices and existing clans keep their previous effective prices

### Requirement: Per-clan price override

An instance operator SHALL be able to override the effective monthly or yearly price for one clan without changing other clans.

#### Scenario: Override is applied

- **WHEN** an operator sets a price override for clan `smiths`
- **THEN** subsequent checkout and renewal calculations for `smiths` use the override

#### Scenario: Override is removed

- **WHEN** an operator removes a clan's price override
- **THEN** the clan retains its current effective price until its next plan change, when the default applies

### Requirement: Clan admins can manage their subscription through Stripe

A clan admin SHALL be able to start a subscription, switch between monthly and yearly plans, update payment details, and cancel through the provider-hosted billing experience.

#### Scenario: Checkout succeeds

- **WHEN** a clan admin completes Stripe Checkout for a plan
- **THEN** the clan's billing status becomes active for that plan

#### Scenario: Plan change succeeds

- **WHEN** a clan admin changes plans in the billing portal
- **THEN** subsequent renewals use the selected plan and price

#### Scenario: Cancellation completes

- **WHEN** a clan admin cancels the subscription through the billing portal
- **THEN** the clan's billing status reflects cancellation at the provider-defined effective date

### Requirement: Billing webhooks are idempotent

The system SHALL verify provider webhook signatures and process each provider event at most once. Retried events MUST NOT duplicate charges, state changes, or audit entries.

#### Scenario: Retried event

- **WHEN** the provider delivers the same subscription event twice
- **THEN** the clan's billing state is changed only once

#### Scenario: Invalid signature

- **WHEN** a webhook request has an invalid signature
- **THEN** the system rejects it and leaves billing state unchanged

### Requirement: Billing state reflects provider status

The system SHALL reflect provider subscription and payment outcomes as billing statuses available to support and billing screens.

#### Scenario: Payment fails

- **WHEN** the provider reports a failed payment
- **THEN** the clan's billing status becomes past due and the clan receives a payment notice

#### Scenario: Payment recovers

- **WHEN** the provider reports a recovered payment
- **THEN** the clan's billing status returns to active

### Requirement: Operators can support billing exceptions

An instance operator SHALL be able to issue refunds, cancel subscriptions, and reconcile a clan's billing state against the provider. Each action MUST be audited.

#### Scenario: Reconcile after webhook outage

- **WHEN** an operator reconciles a clan after missed webhooks
- **THEN** the clan's stored billing state matches the provider's current state

#### Scenario: Refund is issued

- **WHEN** an operator issues a refund for a clan
- **THEN** the provider records the refund and the system writes an audit entry

### Requirement: Payment secrets are never exposed to clients

Client-visible billing configuration SHALL contain only public display data. Provider secret keys and webhook secrets MUST NOT be returned to browsers.

#### Scenario: Billing screen loads

- **WHEN** a clan admin opens the billing screen
- **THEN** the response includes plan names and prices but no provider secret material
