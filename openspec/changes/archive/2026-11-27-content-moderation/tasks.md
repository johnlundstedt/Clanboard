# Tasks

## 1. Policy data and rollout controls

- [x] 1.1 Add `moderation_terms`, policy actor/timestamp fields, and calendar content-flag storage to `server/src/schema.ts`, generated migrations, and `d1-schema.ts`; verify SQLite and D1 parity tests pass with the new tables and indexes.
- [x] 1.2 Add the versioned built-in baseline blocklist with internal category labels and no UI category toggles; verify identical terms load on both backends and no existing user row is scanned or changed.
- [x] 1.3 Add an enable/disable configuration flag for enforcement to both deployment paths; verify that disabling enforcement leaves all stored content and policy records unchanged.
- [x] 1.4 Document moderation configuration and the forward-only behavior in `README.md` and `docs/spec.md`; verify the documented flag names and behavior match the implementation.

## 2. Shared evaluator and check endpoint

- [x] 2.1 Implement the shared server evaluator with Unicode/case/spacing normalization, conservative leetspeak and repeated-character handling, whole-term/phrase matching, and policy precedence; verify unit tests cover evasion cases, harmless substring cases, and allowlist precedence.
- [x] 2.2 Return a stable field/code error descriptor with a generic family-friendly-language message; verify responses and logs never include the raw value or matched term.
- [x] 2.3 Cap evaluated text length and cache effective policy per scope; verify long inputs are rejected or evaluated predictably and repeated saves do not reload the full term set.
- [x] 2.4 Add an authenticated, rate-limited `/api/moderation/check` endpoint that returns the advisory evaluator result and cannot modify policy; verify direct API tests cover allowed, blocked, and rate-limited responses.

## 3. Server write integration

- [x] 3.1 Wire moderation into admin settings, role names, and member names in `server/src/core/admin.ts`; verify blocked saves make no partial update and accepted values retain their original text on SQLite and D1.
- [x] 3.2 Wire moderation into login/profile/clan signup names in `server/src/core/auth.ts`; verify blocked names are rejected at signup and profile update while login uses stored names normally.
- [x] 3.3 Wire moderation into task categories and task name/description create/update in `server/src/core/tasks.ts`; verify rejected writes leave tasks, occurrences, and categories unchanged.
- [x] 3.4 Wire moderation into list names and item add/edit in `server/src/core/lists.ts`; verify blocked item text is not stored and list ordering/checked state is unaffected.
- [x] 3.5 Wire moderation into meal text upserts in `server/src/core/mealplan.ts`; verify blocked text does not replace an existing meal entry and accepted text is stored verbatim.
- [x] 3.6 Wire moderation into holiday create/update in `server/src/core/holidays.ts`; verify blocked holiday names are rejected and icon suggestion still uses the original accepted name.
- [x] 3.7 Wire moderation into calendar connection labels in `server/src/core/calendar.ts`; verify blocked labels are rejected while calendar IDs, keys, and sync behavior are unaffected.
- [x] 3.8 Confirm password, password-reset, API key, and operator support-note paths are not wired to moderation; verify tests show those fields are unaffected by blocked terms.

## 4. Policy management and audit

- [x] 4.1 Add operator-only global term add/remove routes; verify clan admins and ordinary members receive authorization errors.
- [x] 4.2 Add clan-admin allow and extra-blocked term routes scoped to the caller's clan; verify cross-clan ids are treated as not found.
- [x] 4.3 Verify precedence end to end through the API: clan allowlist beats global/built-in blocks, clan extra blocks add to the baseline, and other clans remain unchanged.
- [x] 4.4 Write audit entries for every policy create/update/delete with actor, action, scope, and old/new values; verify rejected content saves produce no audit entry containing user text.

## 5. Client feedback and policy UI

- [x] 5.1 Add a shared client pre-check that calls `/api/moderation/check` on relevant field blur/submit; verify users see an immediate inline error while server rejection remains authoritative.
- [x] 5.2 Extend client error handling to render the new field/code descriptor without changing existing error displays; verify the message is generic and never shows the matched term.
- [x] 5.3 Add the clan-admin policy screen for allow terms and extra blocked terms; verify it only shows and edits the current clan's terms.
- [x] 5.4 Add the operator global-term screen; verify it is hidden from clan admins and ordinary members and writes only global terms.
- [x] 5.5 Document the false-positive workflow for admins and operators; verify the docs explain allowlisting, extra blocks, and that existing content is not scanned.

## 6. External calendar masking

- [x] 6.1 Evaluate calendar event titles and locations during sync and store per-field flags without changing the raw synced values; verify blocked events still synchronize.
- [x] 6.2 Refresh calendar flags when policy terms change; verify allowlisting a term removes the flag without requiring a manual resync.
- [x] 6.3 Mask flagged titles/locations in calendar and dashboard renderers with a neutral placeholder; verify event time, attendees, and unflagged fields remain visible.
- [x] 6.4 Add client and core tests for flagged and allowlisted calendar text; verify masking and flag refresh behave the same on both deployment paths.

## 7. Rollout and integration verification

- [x] 7.1 Run a full two-clan moderation scenario on SQLite: signup/admin names, tasks, lists, meals, holidays, settings, policy changes, calendar masking, and disabled enforcement; verify no cross-clan policy leakage.
- [x] 7.2 Run the same scenario against D1/Miniflare and the Worker entry; verify parity with SQLite and no generated-schema drift.
- [x] 7.3 Run `openspec validate --strict content-moderation`, server lint/typecheck/tests, client build/tests, and Docker build; verify all commands pass.
- [x] 7.4 Exercise enable and rollback with a copied database; verify disabling enforcement restores writes immediately and leaves all stored content intact.

## Workflow follow-up

- Archive the change after review and deployment rehearsal are complete.
- Verify the archived specs and main spec inventory after archive.
