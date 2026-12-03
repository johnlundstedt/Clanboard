# demo-environment Specification

## Purpose

Defines the hosted demo instance, its shared login, seeded household content, and periodic reset behavior so prospects can explore Clanboard without affecting customer data.

## Requirements

### Requirement: Demo deployment is isolated

The demo environment SHALL use dedicated application data and configuration, and its reset process MUST NOT read or modify production data.

#### Scenario: Demo reset runs

- **WHEN** the demo reset process runs
- **THEN** only the demo environment's application data is changed

#### Scenario: Production environment receives no reset trigger

- **WHEN** the production scheduled job runs
- **THEN** no demo reset occurs and production data is unchanged

### Requirement: Demo resets only when enabled

The reset behavior SHALL be active only in the demo environment.

#### Scenario: Demo mode enabled

- **WHEN** the reset schedule fires in the demo environment
- **THEN** the demo baseline is restored

#### Scenario: Demo mode absent

- **WHEN** the reset schedule fires outside the demo environment
- **THEN** no data is deleted or reseeded

### Requirement: Shared demo login provides owner access

The demo SHALL provide one published owner account that can sign in without email verification, social sign-in, or outbound email delivery.

#### Scenario: Visitor signs in to the demo

- **WHEN** a visitor submits the published demo credentials
- **THEN** the visitor is signed in as the owner of the seeded clan with normal write access

#### Scenario: Demo sign-in after reset

- **WHEN** a visitor signs in after a successful reset
- **THEN** the published demo credentials still grant owner access

### Requirement: Seeded household is deterministic

Each successful reset SHALL create exactly one demo clan named `Fraser` and set the Admin → Basic Settings "Clan name" field to `Fraser`. Members SHALL be listed by first name only: Claire, Jamie, Brianna, William, and Frances. Birthdays SHALL use October 20 for Claire, May 17 for Jamie, November 23 for Brianna, January 9 for William, and June 1 for Frances, with years chosen to keep the seeded family age-relative.

#### Scenario: Reset completes

- **WHEN** a reset completes successfully
- **THEN** the demo contains one `Fraser` clan with those five members and no stale demo members

#### Scenario: Repeated reset

- **WHEN** the reset runs twice without intervening visitor changes
- **THEN** the second reset leaves the same household baseline as the first

#### Scenario: Basic Settings clan name is present

- **WHEN** an admin opens Basic Settings after a reset
- **THEN** the "Clan name" field contains `Fraser`

### Requirement: Seeded chores are age-appropriate

Each successful reset SHALL create household chores assigned across the five family members, with more independent chores for adults and the 12-year-old than for the younger children.

#### Scenario: Chores are present after reset

- **WHEN** a visitor opens the task views after a reset
- **THEN** age-appropriate chores are visible and assigned to the Fraser family members

#### Scenario: Child chores require review where appropriate

- **WHEN** a visitor opens chores assigned to Frances or William
- **THEN** chores needing adult approval are marked for review

### Requirement: Each member has a mix of tasks due today

Each successful reset SHALL create two non-recurring tasks due today for each of the five members, with one completed and one outstanding per member.

#### Scenario: Today's task mix is visible

- **WHEN** a visitor opens the task list after a reset
- **THEN** every member has one completed and one outstanding task due today

### Requirement: Seeded shopping lists cover multiple stores

Each successful reset SHALL create separate shopping lists for Walmart, Costco, Target, and CVS with plausible household items.

#### Scenario: Store lists are present

- **WHEN** a visitor opens the lists view after a reset
- **THEN** separate Walmart, Costco, Target, and CVS lists contain shopping items

#### Scenario: Visitor edits are cleared

- **WHEN** a visitor changes a seeded shopping list and the next reset runs
- **THEN** the list returns to its seeded baseline

### Requirement: Seeded meal plan covers the current week

Each successful reset SHALL create a healthy seven-day meal plan with breakfast, lunch, dinner, and snack entries relative to the week in which the reset runs.

#### Scenario: Weekly meal plan is present

- **WHEN** a visitor opens the meal plan after a reset
- **THEN** breakfast, lunch, dinner, and snack are present for each day of the current week

#### Scenario: Meal plan rolls forward after reset

- **WHEN** a reset runs in a later week
- **THEN** meal plan dates correspond to that later week

### Requirement: Reset runs every six hours

The demo environment SHALL restore its baseline every six hours.

#### Scenario: Scheduled six-hour reset fires

- **WHEN** the six-hour demo schedule fires
- **THEN** visitor-created demo data is removed and the seeded baseline is restored

#### Scenario: Schedule does not run hourly

- **WHEN** the ordinary frequent background schedule fires
- **THEN** no demo reset occurs

### Requirement: Reset is repeatable and leaves no partial state

A reset SHALL be repeatable and MUST NOT leave the demo in a partially cleared or partially seeded state.

#### Scenario: Successful repeated reset

- **WHEN** the same reset procedure is run more than once
- **THEN** each run produces the complete demo baseline

#### Scenario: Failed reset

- **WHEN** any part of a reset fails
- **THEN** the demo is not left with only part of the seeded household data

### Requirement: Reset procedure is verifiable locally

The same reset behavior used by the demo schedule SHALL be runnable against a local SQLite database for verification.

#### Scenario: Local verification run

- **WHEN** a maintainer runs the supported local reset command against a seeded SQLite database
- **THEN** the resulting data matches the demo baseline

#### Scenario: Local verification after visitor-like edits

- **WHEN** a maintainer edits local demo data and runs the local reset command
- **THEN** the edits are removed and the baseline is restored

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
