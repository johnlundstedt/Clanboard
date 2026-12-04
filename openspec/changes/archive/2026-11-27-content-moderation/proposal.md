# Proposal

## Why

Clanboard is a family hub used on phones and an always-on wall display by children and adults, but it has no content policy: any user-authored name, task, list item, or meal entry can be written and displayed verbatim. A local, deterministic language filter prevents offensive content from entering clan-visible surfaces without adding a paid moderation dependency to a self-hostable app.

## What Changes

- Add a shared local language policy that rejects saves containing blocked offensive or inappropriate language with an actionable field-level error.
- Use a built-in baseline blocklist with normalization for case, spacing, leetspeak substitutions, and repeated characters, plus an instance-wide operator-managed term list.
- Let each clan admin maintain extra blocked terms and an allowlist for false positives; policy changes are scoped to one clan and audited.
- Apply the policy to clan-visible user-authored text: member and clan names, roles, task categories, task names and descriptions, list names and items, meal text, holiday names, family name, and calendar connection labels.
- Exclude credentials, API keys, password/password-reset values, and private operator support notes; existing stored content is not scanned, rewritten, or deleted.
- Flag and mask blocked text in read-only external calendar event titles and locations at display time, with an admin allowlist path for false positives.
- Add client-side pre-checks for immediate feedback, while keeping the server as the authoritative enforcement point for every API write.
- Add audit logging for policy changes and tests covering normalization, false positives, clan scoping, and all affected write paths.

## Capabilities

### New Capabilities

- `content-moderation`: local offensive-language policy, server-side rejection on save, allow/block term management, detection flags for external calendar text, and audit behavior.

### Modified Capabilities

None. The project has no archived specs today.

## Impact

- Server: new `core/moderation.ts`, policy tables on `server/src/schema.ts`, Drizzle migrations and `d1-schema.ts`, and validation calls in `core/admin.ts`, `core/auth.ts`, `core/tasks.ts`, `core/lists.ts`, `core/mealplan.ts`, `core/holidays.ts`, and `core/calendar.ts`.
- Client: shared field-error messaging, pre-check helper, admin policy screens for clan admins and instance operators, and masked rendering for flagged calendar event fields.
- Data model: global/clan policy terms, normalization/version metadata for the built-in list, and detection flags for external calendar fields.
- Dependencies: no external moderation service, API key, or network dependency; the built-in blocklist is versioned with the app.
- Relationship to `multi-tenant-clans`: operator and clan-admin policy ownership depend on the roles and scoping introduced there. Until that change lands, clan-level ownership uses the existing single-household admin role.
- Tests: SQLite and D1 parity tests, moderation unit tests, write-path rejection tests, policy-management authorization tests, and client tests for pre-check feedback and calendar masking.
