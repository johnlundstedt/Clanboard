# Tasks

## 1. Remove `CLAN_NAME` and stop renaming at boot

- [x] 1.1 Confirm the working-tree removal of `CLAN_NAME` from `server/src/core/config.ts` (type, default, loader), the Worker `Env` in `server/src/worker.ts`, and `server/test/email-identity.migration.test.ts`; verify `grep -rn CLAN_NAME server client README.md` finds nothing outside archived OpenSpec docs.
- [x] 1.2 Confirm the boot step in `server/src/core/tenant-migration.ts` inserts clan 1 with the fixed placeholder `'My Clan'` via `INSERT OR IGNORE` and no longer updates `clans.name`; add a test in `server/test/tenant.schema.test.ts` that renames clan 1, reruns the boot migration, and asserts the name is preserved on both SQLite and D1 backends.
- [x] 1.3 Confirm README first-run text, environment table, and Wrangler secret list no longer mention `CLAN_NAME`, and add a note that clan names are set in Admin → Basic Settings; verify `client/scripts/check-config-docs.mjs` passes.

## 2. Migrate `family_name` into `clans.name`

- [x] 2.1 Add a guarded boot-migration step in `server/src/core/tenant-migration.ts` that copies each clan's trimmed, non-empty `family_name` setting (capped at 80 characters) into `clans.name`, updates `updated_at`, then deletes all `family_name` settings rows; verify a new test seeds two clans (one with `family_name = 'Fraser'`, one with an empty value) and asserts the resulting names and that no `family_name` rows remain, on SQLite and D1.
- [x] 2.2 Extend that test to rerun the migration after renaming a clan and assert the rename survives; update `server/test/tenant.schema.test.ts` cases that seed `family_name` so they assert the new migrated state.

## 3. Server: one read and write path

- [x] 3.1 In `server/src/core/admin.ts`, make `getAdminSettings` return `clan_name` from the clans row and make `updateAdminSettings` accept `clan_name` and delegate to `setClanName` (trim, required, 80-character cap, `clan_name` moderation); drop `family_name` handling; update `server/test/admin.core.test.ts`, `server/test/clan-settings.test.ts`, and `server/test/cross-tenant-isolation.test.ts` to cover save, blank rejection, moderation rejection, and per-clan isolation via `clan_name`.
- [x] 3.2 In `server/src/core/auth.ts`, replace the working-tree `family_name` fallback with `clan_name: clan?.name || "Clanboard"` and remove `family_name` from the session payload type and value; update `server/test/auth.core.test.ts` to assert `clan_name` reflects `clans.name` and `family_name` is absent.
- [x] 3.3 Remove the unused `GET/PATCH /clan` routes from `server/src/modules/admin/index.js`; verify no client or test references `/api/admin/clan` and the admin route tests pass.
- [x] 3.4 Verify the non-admin path: add or extend a route test asserting a member without admin access cannot change `clan_name` through the settings endpoint.

## 4. Client: show and edit the single name

- [x] 4.1 Bind `client/src/modules/admin/BasicSettingsPanel.jsx` "Clan name" to `clan_name` (load, save, moderation field key `clan_name`) and change the preview to show the name as entered; verify client tests and build pass and a manual save updates the header after reload.
- [x] 4.2 Change `DashboardPage.jsx` and `TasksPage.jsx` headings to use `user.clan_name` without appending " Clan" ("{name}" and "{name}’s Tasks"); verify `grep -rn family_name client/src` returns nothing and client tests pass.
- [x] 4.3 Confirm `App.jsx` and `KioskShell.jsx` headers render `user.clan_name` unchanged; verify manually that renaming in Basic Settings updates the app header, kiosk header, dashboard, and tasks headings.

## 5. Demo seed

- [x] 5.1 Remove the `family_name` settings row from `server/sql/demo-reset.sql`, keep `clans.name = 'Fraser'`, regenerate `server/src/db/demo-reset-sql.ts` with the generator script, and update `server/test/demo-reset.test.ts` (and any other demo test asserting `family_name`) to assert Basic Settings returns `clan_name = 'Fraser'`; verify the demo tests pass.
- [x] 5.2 Update the `demo-environment-reset` change's design and task 2.2 wording to say the demo name is set in `clans.name` rather than `family_name`; verify `openspec validate demo-environment-reset --strict` still passes.

## 6. Integration verification

- [x] 6.1 Run server typecheck and the full server test suite on both backends; verify both pass.
- [x] 6.2 Run client tests and production build; verify both pass.
- [x] 6.3 Apply schema and demo reset to a fresh local database, sign in as the demo owner, and verify the header shows "Fraser" under the member name and Basic Settings shows "Fraser"; rename it and verify the change persists across a server restart.
- [x] 6.4 Run `openspec validate unify-clan-name --strict`; verify the change is valid.

## Workflow follow-up

- Archive `global-email-login` before archiving this change so the modified tenant-migration requirement applies cleanly.
- Remove `CLAN_NAME` from production and demo Wrangler secrets and any container `.env` after deploying.
- Archive this change after review.
