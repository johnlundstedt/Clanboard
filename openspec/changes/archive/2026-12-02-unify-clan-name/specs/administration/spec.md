# Spec Delta

## ADDED Requirements

### Requirement: Clan admins rename the clan in Basic Settings

A clan SHALL have exactly one display name. Admin → Basic Settings SHALL show that name in its "Clan name" field and let a clan admin change it. Saving MUST trim the value, reject an empty name, limit it to 80 characters, apply content moderation, and change only the admin's own clan.

#### Scenario: Signup name appears in Basic Settings

- **WHEN** a visitor signs up with the clan name "The Frasers" and the new admin opens Admin → Basic Settings
- **THEN** the "Clan name" field contains "The Frasers"

#### Scenario: Admin renames the clan

- **WHEN** a clan admin changes "Clan name" to "Fraser Clan" in Basic Settings and saves
- **THEN** the clan's name is "Fraser Clan" for every member, including after reload and after a server restart

#### Scenario: Empty name is rejected

- **WHEN** a clan admin saves Basic Settings with a blank "Clan name"
- **THEN** the save is rejected with a validation error and the clan keeps its previous name

#### Scenario: Disallowed name is rejected

- **WHEN** a clan admin saves a clan name that content moderation blocks
- **THEN** the save is rejected with the moderation error and the clan keeps its previous name

#### Scenario: Rename stays in the admin's clan

- **WHEN** an admin of clan `smiths` renames their clan
- **THEN** no other clan's name changes

#### Scenario: Non-admin cannot rename

- **WHEN** a member without admin access attempts to change the clan name
- **THEN** the request is denied and the name is unchanged

### Requirement: One clan name is shown everywhere

Every place that displays a clan's name SHALL show the single stored clan name exactly as entered, without adding words such as "Clan". This includes the app header, kiosk header, dashboard and tasks headings, operator portal, and invitation emails.

#### Scenario: Header shows the Basic Settings name

- **WHEN** a clan admin sets "Clan name" to "Fraser" and any member of that clan signs in
- **THEN** the app header shows "Fraser" beneath the member's name

#### Scenario: Surfaces agree after a rename

- **WHEN** a clan admin renames the clan
- **THEN** the dashboard heading, tasks heading, kiosk header, operator portal, and new invitation emails all use the new name

#### Scenario: No duplicated suffix

- **WHEN** the clan name is "Smith Clan"
- **THEN** the dashboard heading shows "Smith Clan" and not "Smith Clan Clan"
