# Spec Delta

## ADDED Requirements

### Requirement: Seeded members have avatars

Each successful reset SHALL give every seeded member their own avatar image: Claire, Jamie, Brianna, William, and Frances each SHALL show the demo image named after them wherever member avatars appear, instead of initials.

#### Scenario: Avatars are present after reset

- **WHEN** a visitor views the household members after a reset
- **THEN** each of the five members is shown with their own avatar image rather than initials

#### Scenario: Visitor photo changes are reverted

- **WHEN** a visitor uploads a new photo for a member, or removes a member's photo, and the next reset runs
- **THEN** that member is shown with their seeded avatar again

### Requirement: Demo avatars are not cached by installed apps

The demo avatar images SHALL NOT be downloaded into the offline cache of an installed app, in the demo or any other environment.

#### Scenario: App is installed outside the demo

- **WHEN** a user installs the app from a non-demo deployment
- **THEN** the demo avatar images are not stored in the installed app's offline cache
