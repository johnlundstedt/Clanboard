# app-routing Specification

## Purpose

Defines where the Clanboard application lives in the site's URL space, how the installed app is confined to it, how old application URLs keep working, and where users land when their session ends.

## Requirements

### Requirement: The application lives under /app

Every application view SHALL be served under `/app`. The board SHALL be at `/app`, and the sign-in, signup, social signup, onboarding, invitation, kiosk, kiosk pairing, billing, profile, admin, and operator views SHALL be at the same path they had before, prefixed with `/app`. An unknown path under `/app` MUST show the application's not-found view.

#### Scenario: Signed-in user opens the board

- **WHEN** a user with a valid session opens `/app`
- **THEN** the board for the user's clan is shown

#### Scenario: Signed-out visitor opens the board

- **WHEN** a visitor without a session opens `/app`
- **THEN** the sign-in form is shown

#### Scenario: Nested view

- **WHEN** a clan admin opens `/app/admin/members`
- **THEN** the members section of Admin is shown

#### Scenario: Unknown app path

- **WHEN** a user opens `/app/does-not-exist`
- **THEN** the application's not-found view is shown

### Requirement: Successful sign-in opens the application

After a successful sign-in by password or social provider, or after completing onboarding, the browser SHALL open `/app`, or `/app/onboarding` when the clan still requires onboarding.

#### Scenario: Password sign-in

- **WHEN** a member signs in at `/app/login` with valid credentials and the clan has completed onboarding
- **THEN** the browser opens `/app`

#### Scenario: Social sign-in

- **WHEN** a provider callback signs in an existing linked user
- **THEN** the browser is redirected to `/app`

#### Scenario: Social sign-up continues in the app

- **WHEN** a provider callback returns an identity that is not linked to any user
- **THEN** the browser is redirected to `/app/social-signup`

#### Scenario: Social account linked from the profile

- **WHEN** a signed-in user links a social identity from their profile
- **THEN** the browser is redirected to `/app/profile` with the security section open and a linked confirmation

### Requirement: Legacy application paths redirect permanently

A request for a former top-level application path (`/login`, `/signup`, `/social-signup`, `/onboarding`, `/invite`, `/kiosk`, `/kiosk/pair`, `/billing`, `/billing/success`, `/profile`, `/admin` and `/admin/*`, `/operator`) SHALL receive a permanent redirect to the same path under `/app` with its query string unchanged.

#### Scenario: Emailed invitation from before the move

- **WHEN** a user opens `/invite?token=abc` from an older invitation email
- **THEN** the response is a permanent redirect to `/app/invite?token=abc`

#### Scenario: Printed pairing QR from before the move

- **WHEN** a tablet opens `/kiosk/pair?token=abc`
- **THEN** the response is a permanent redirect to `/app/kiosk/pair?token=abc` and pairing proceeds normally

#### Scenario: Admin section bookmark

- **WHEN** a user opens `/admin/members`
- **THEN** the response is a permanent redirect to `/app/admin/members`

#### Scenario: Unrelated path is not redirected

- **WHEN** a visitor opens a path that is neither a marketing page, an application path, nor a legacy application path
- **THEN** no redirect into `/app` is issued

### Requirement: The installed app is confined to /app

The web app manifest SHALL declare a scope that covers `/app` and every path under it, and nothing outside it, and SHALL open `/app` on launch. The app's offline handling MUST answer only navigations under `/app` and MUST NOT serve the application for the marketing pages, `/api`, or `/uploads`.

#### Scenario: Launch from the home screen

- **WHEN** a user launches the installed app
- **THEN** it opens `/app`

#### Scenario: Marketing page in a browser with the app installed

- **WHEN** a browser with the installed app navigates to `/`, `/privacy`, or `/terms`
- **THEN** the page is fetched from the server and the application is not shown

### Requirement: Ending a session lands on the sign-in page

Logging out from any surface (user menu, kiosk shell, or onboarding), and the app detecting an expired or invalid session, SHALL clear the client session and replace the current URL with `/app/login`. Signing in again from there MUST open the signed-in user's own landing page, not the page the previous user was on.

#### Scenario: Member logs out from the admin page

- **WHEN** a signed-in member on `/app/admin/members` chooses "Log out"
- **THEN** the session ends and the browser shows the sign-in form at `/app/login`

#### Scenario: Wall display logs out

- **WHEN** a paired kiosk logs out from the kiosk shell
- **THEN** the session ends and the display shows the sign-in form at `/app/login`

#### Scenario: Session expires

- **WHEN** an API request reports that the session is no longer valid
- **THEN** the browser shows the sign-in form at `/app/login`

#### Scenario: Next user signs in

- **WHEN** a member logs out from `/app/admin/members` and a different member signs in at `/app/login`
- **THEN** the second member lands on `/app` (or `/app/onboarding` if required), not on the admin page

### Requirement: Generated links point into /app

Every link the server generates for a user to open in the application SHALL use the `/app` path. This includes invitation links, kiosk pairing URLs and QR codes, billing checkout success and cancel URLs, the billing portal return URL, and sign-in links in emails.

#### Scenario: New invitation

- **WHEN** an admin invites a member
- **THEN** the invitation link has the form `<site>/app/invite?token=...`

#### Scenario: Billing checkout completes

- **WHEN** a clan admin completes checkout
- **THEN** the payment provider returns the browser to `<site>/app/billing/success`

#### Scenario: Welcome email

- **WHEN** the system sends a welcome or temporary-password email
- **THEN** its sign-in link points to `<site>/app/login`
