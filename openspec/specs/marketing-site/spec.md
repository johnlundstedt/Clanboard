# marketing-site Specification

## Purpose

Defines the public pages that sit outside the application, what every visitor receives at those URLs, and how they lead visitors into the app to sign in or sign up.

## Requirements

### Requirement: The root URL is the marketing homepage

`/` SHALL serve the marketing homepage to every visitor. The response MUST NOT depend on whether the request carries a valid session, and MUST NOT be the application shell.

#### Scenario: Signed-out visitor opens the root

- **WHEN** a visitor without a session opens `/`
- **THEN** the marketing homepage is shown

#### Scenario: Signed-in user opens the root

- **WHEN** a user with a valid session opens `/`
- **THEN** the marketing homepage is shown, not the application

#### Scenario: Device with the installed app opens the root

- **WHEN** a browser that has installed the Clanboard app opens `/`
- **THEN** the marketing homepage is loaded from the server, not the application from the app's offline cache

### Requirement: Marketing pages link into the application

The marketing homepage's sign-in links SHALL point to `/app/login` and its sign-up links SHALL point to `/app/signup`.

#### Scenario: Visitor clicks Log in

- **WHEN** a visitor clicks a "Log in" link on the homepage
- **THEN** the browser opens `/app/login`

#### Scenario: Visitor clicks Sign up

- **WHEN** a visitor clicks any sign-up call to action on the homepage
- **THEN** the browser opens `/app/signup`

### Requirement: Privacy and terms pages exist

The site SHALL serve a privacy page at `/privacy` and a terms page at `/terms`, styled as marketing pages with a link back to `/`. Until final text is written each page MUST state that it is a placeholder.

#### Scenario: Footer privacy link

- **WHEN** a visitor follows the homepage footer link to `/privacy`
- **THEN** the privacy page is shown, not the application's not-found view

#### Scenario: Footer terms link

- **WHEN** a visitor follows the homepage footer link to `/terms`
- **THEN** the terms page is shown, not the application's not-found view

### Requirement: Crawlers index marketing pages only

`robots.txt` SHALL disallow `/app/`, `/api/`, and `/uploads/`, and the sitemap SHALL list `/`, `/privacy`, and `/terms` and no application URL.

#### Scenario: Crawler reads robots.txt

- **WHEN** a crawler fetches `/robots.txt`
- **THEN** it is disallowed from `/app/` and allowed on the marketing pages

#### Scenario: Crawler reads the sitemap

- **WHEN** a crawler fetches the sitemap
- **THEN** it lists the homepage, privacy, and terms pages and no `/app` URL
