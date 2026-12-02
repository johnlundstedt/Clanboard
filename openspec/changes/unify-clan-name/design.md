# Design

## Context

See proposal.md for motivation. Current state:

- `clans.name` is written by signup (`core/signup.ts`, email and social paths), the boot insert in `core/tenant-migration.ts`, and an unused `PATCH /api/admin/clan` route (`core/clans.ts#setClanName`). The session payload's `clan_name` (header, kiosk) and the operator portal read it.
- `settings.family_name` (per clan) is written only by Basic Settings (`core/admin.ts#updateAdminSettings`) and read into the session payload as `family_name`. The dashboard and tasks pages show `"${family_name} Clan"`.
- The demo seed (`server/sql/demo-reset.sql`) writes both: `clans.name = 'Fraser'` and `family_name = 'Fraser'`.
- The working tree already holds an uncommitted first pass from this investigation: `CLAN_NAME` removed from `config.ts`, `worker.ts`, README, and one test; the boot `UPDATE clans SET name` removed; and `auth.ts` changed to prefer `family_name` for `clan_name`. The tasks below keep the first two and replace the `auth.ts` fallback.
- `openspec/changes/global-email-login` (implemented, not yet archived) also modifies the tenant-migration "Default clan identity is configurable" requirement. This change's delta is written against that post-global-email-login text (owner email configurable, no slug), so archive `global-email-login` first.

## Goals / Non-Goals

**Goals:**

- One stored clan name (`clans.name`), one write path for clan admins (Basic Settings), one read path for every display surface.
- Existing clans keep the name their admins chose in Basic Settings.

**Non-Goals:**

- Letting operators rename clans from the operator portal (not offered today; unchanged).
- Changing the signup form or its suggested default name.
- Reworking the Basic Settings layout beyond the field binding and preview text.

## Decisions

**Keep `clans.name`, retire `family_name`.** The name is an attribute of the clan entity, already used by signup, operator search, invitations, and tenant code, and it lives in a real column with an `updated_at`. `family_name` is a loose settings key read in three places. Alternative (keep `family_name`, drop the column's display role) would leave signup, operator search, and emails pointing at a value nobody edits.

**Basic Settings writes through `setClanName`.** `updateAdminSettings` accepts `clan_name` and calls the existing `setClanName` (trim, non-empty, 80-character cap, moderation under the `clan_name` field key). `getAdminSettings` returns `clan_name` from the clans row. The API key is renamed from `family_name` to `clan_name` so the same name is used end to end; the client panel and its moderation hook switch to `clan_name`. Alternative (keep the `family_name` key as an alias) adds a second name for the same thing with no remaining caller.

**Remove `GET/PATCH /api/admin/clan`.** No client calls it, and keeping it would leave two admin write paths with separate audit/validation stories.

**Session payload exposes only `clan_name`.** `getMePayload` returns `clan_name: clan.name` (falling back to "Clanboard" only if the row is missing) and drops `family_name`. Dashboard and tasks headings render `clan_name` as-is: "{clan_name}" and "{clan_name}'s Tasks" (the tasks heading keeps its existing curly apostrophe). No " Clan" suffix is appended, so full names like "Smith Clan" don't double up.

**Migration copies `family_name` into `clans.name` once.** A guarded step in the boot migration runs `UPDATE clans SET name = trim(value), updated_at = now FROM settings WHERE key = 'family_name' AND trim(value) <> ''` (written portably for SQLite and D1, truncated to 80 characters), then `DELETE FROM settings WHERE key = 'family_name'`. Because the delete removes the source, re-running is a no-op and can never clobber a later rename. Values are copied verbatim; existing "Fraser"-style values display as "Fraser" rather than "Fraser Clan", which admins can edit. Alternative (append " Clan" during copy) guesses at intent and would mangle values like "The Frasers".

**Boot insert uses a fixed placeholder.** `INSERT OR IGNORE INTO clans (id = 1, name = 'My Clan', …)`; no boot-time update of the name. `CLAN_NAME` is removed from config, the Worker `Env`, and docs.

**Demo seed sets only `clans.name`.** Drop the `family_name` settings row from `demo-reset.sql`, keep `clans.name = 'Fraser'`, and regenerate `demo-reset-sql.ts`. The demo-environment spec ("Basic Settings Clan name field contains Fraser") remains satisfied.

## Risks / Trade-offs

- [Third-party or cached clients still send `family_name` to the settings API] → It is silently ignored; Basic Settings and the SPA ship together, so only stale tabs are affected until reload.
- [Clan whose `clans.name` was customised by signup but whose admin later typed a different Basic Settings name] → Basic Settings value wins, matching what admins most recently edited and saw on the dashboard.
- [Operators who relied on `CLAN_NAME` to rename clan 1] → Documented as breaking; rename in Basic Settings instead.
- [Ordering against the unarchived `global-email-login` change] → Archive that change before this one so the MODIFIED requirement header and text match.

## Migration Plan

1. Deploy; the boot migration copies `family_name` into `clans.name` and deletes the settings rows on first start (SQLite container and D1 Worker alike).
2. Remove `CLAN_NAME` from any `.env`, Docker, or Wrangler secret configuration (`npx wrangler secret delete CLAN_NAME [--env …]`).
3. Redeploy the demo environment and run the demo reset (or wait for the next scheduled reset) so the seed matches.

Rollback: the previous release reads `family_name`, which no longer exists, so its dashboard heading would fall back to "Clanboard Clan" until an admin re-saves Basic Settings. Clan names in `clans.name` are unaffected.
