# Proposal

## Why

A clan's name is stored in two places: `clans.name` (written by signup, shown in the app header, kiosk, operator portal, and invitation emails) and the per-clan `family_name` setting (edited in Admin → Basic Settings and shown on the dashboard and tasks headings). Nothing keeps them in sync, so the name a clan picks at signup never appears in Basic Settings, and renaming the clan there does not change the header. On top of that, the `CLAN_NAME` environment variable overwrites clan 1's name on every boot, which is why demo.clanboard.app shows "My Clan" instead of "Fraser".

## What Changes

- `clans.name` becomes the only stored clan name. The `family_name` setting is retired.
- Admin → Basic Settings "Clan name" reads and writes `clans.name`, with the same trimming, 80-character limit, required check, and content moderation the clan name already has.
- The name a visitor enters at signup (email or social) appears in Basic Settings without any further step.
- Every surface that shows the clan name (app header, kiosk header, dashboard heading, tasks heading, operator portal, invitation emails) shows the same stored value, as entered, without appending " Clan".
- A one-time boot migration copies each clan's non-empty `family_name` into `clans.name` and deletes the `family_name` settings rows.
- **BREAKING**: The `CLAN_NAME` environment variable is removed. Boot no longer renames clan 1; a brand-new install creates clan 1 with the placeholder name "My Clan" that an admin then changes in Basic Settings.
- **BREAKING**: The session payload drops `family_name`; clients use `clan_name`. Admin settings use `clan_name` instead of `family_name`.
- The unused `GET/PATCH /api/admin/clan` endpoint is removed, leaving Basic Settings as the single write path for clan admins.
- The demo reset seeds the demo clan's name directly in `clans.name` instead of a `family_name` setting.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `administration`: adds the requirement that clan admins rename their clan from Basic Settings and that one clan name is shown everywhere.
- `tenant-migration`: the default clan's display name is no longer configurable through the environment and is never overwritten at boot; existing `family_name` values migrate into the clan name.

## Impact

- Server: `core/auth.ts` (session payload), `core/admin.ts` (settings read/write), `core/clans.ts`, `modules/admin/index.js` (remove `/clan` routes), `core/tenant-migration.ts` (boot insert and `family_name` migration), `core/config.ts` and `worker.ts` (drop `CLAN_NAME`).
- Client: `BasicSettingsPanel.jsx`, `DashboardPage.jsx`, `TasksPage.jsx`, `App.jsx` and `KioskShell.jsx` headers.
- Demo: `server/sql/demo-reset.sql` and the generated `server/src/db/demo-reset-sql.ts`.
- Docs: `README.md` environment table, first-run text, and Wrangler secrets list.
- Tests that assert `family_name` (admin, auth, clan-settings, cross-tenant isolation, tenant schema, email-identity migration, demo reset).
- Deployments that set `CLAN_NAME` should remove it; it is ignored after this change.
