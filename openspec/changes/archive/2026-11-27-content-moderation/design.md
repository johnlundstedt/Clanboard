# Design

## Context

See `proposal.md` for motivation and `specs/content-moderation/spec.md` for behavior. Relevant current constraints:

- All editable text is plain string data rendered as React text nodes or input values; there is no rich text, Markdown, or HTML parsing path.
- Save-side validation is shape-only today: `.trim()`, required checks, enums, dates, URL/email regexes, uniqueness, and capabilities. There is no shared content-validation helper and no schema-validation library in source.
- Server cores are the practical write chokepoints: admin settings/roles/members, auth/profile names, tasks/categories, lists, meal plan, holidays, and calendar connections. HTTP adapters call those cores for both Node and Worker hosts.
- Errors already flow through `HttpError`/`badRequest` and are mapped to `{ error }` responses; field-level metadata must be added without changing that contract.
- The app is self-hostable, single-container, and runs against SQLite via better-sqlite3 and D1 via the Worker. No paid or external moderation service is currently acceptable.
- The active `multi-tenant-clans` change introduces `clanId` scope, clan admins, and instance operators; this design uses that scope when present and a single implicit clan scope before then.
- External calendar events are read-only synced text rendered on dashboards and calendar views, so they need display-time handling rather than write rejection.

## Goals / Non-Goals

**Goals:**

- Make rejection authoritative on the server for every supported field and API client.
- Keep detection local, deterministic, fast, and explainable enough to support allowlisting.
- Support hosted multi-tenant policy ownership without hard-coding one family's language norms.
- Avoid logging or echoing the offensive text or matched term.
- Preserve existing data and keep rollback non-destructive.

**Non-Goals:**

- Semantic hate-speech, harassment, or intent classification.
- Scanning, deleting, or rewriting existing stored user content.
- Blocking calendar synchronization because of event text.
- Filtering credentials, API keys, or private operator support notes.
- Adding a hosted moderation provider, API key, or network dependency.

## Decisions

### 1. One shared server-side evaluator

All supported writes call one policy evaluator with `{ db, clanId, value, fieldType }` before persistence. The evaluator returns `allowed` or a field error descriptor; it never returns the matched term or raw value in logs or responses.

Client pre-checks call a rate-limited `/api/moderation/check` endpoint for immediate feedback and use the same evaluator. The client result is advisory only; every write is rechecked on the server.

**Rationale:** a single evaluator keeps global/clan rules consistent across Node and Worker hosts and prevents direct API callers from bypassing browser checks.

**Alternatives considered:** client-only filtering (trivially bypassed), duplicated client and server lists (drift), per-module ad hoc checks (missed fields).

### 2. Layered policy with explicit precedence

The effective policy is:

```text
built-in baseline terms
  + operator global extra terms
  + clan extra blocked terms
  - clan allowlisted terms
```

Allowlisting has highest precedence for that clan. A clan allowlisted term suppresses a match from the built-in baseline, operator list, or clan extra list only inside that clan. Block terms are matched as whole terms or phrases, not raw substrings, to reduce false positives such as names that contain harmless letter sequences.

**Rationale:** a safe default is needed for every clan, but family norms differ and false positives must be locally resolvable without waiting for an operator.

Built-in categories are internal labels only in the first release; operators manage global terms rather than toggling categories.

**Alternatives considered:** operator-only policy (hosted consistency but poor false-positive recovery), clan-only policy (weak default), raw substring matching (high false-positive rate), category toggles (more control but more UI and testing for a case the allowlist already covers).

### 3. Local normalization before matching

The evaluator applies Unicode normalization, case folding, removal of zero-width/invisible characters, whitespace/punctuation collapsing, common leetspeak substitutions, and repeated-character collapsing to a temporary evaluation string. The stored value is never normalized.

**Rationale:** simple visual evasions are common and cheap to catch locally; normalization remains explainable and deterministic.

**Alternatives considered:** fuzzy matching or edit distance (more evasions caught but more false positives), provider-based semantic classification (rejected dependency), storing normalized text (changes user data).

### 4. Policy data is scoped and audited

`moderation_terms` stores `scope` (`global` or `clan`), `clan_id`, `kind` (`block` or `allow`), `term`, `category` label, actor metadata, and timestamps. Built-in baseline terms are versioned in app configuration; operator rows add global terms and cannot be edited by clan admins. Clan rows are read and written only with the caller's validated `clanId`.

Every policy create/update/delete writes an audit entry with actor, scope, action, and old/new values. Rejected user saves do not create audit entries because they may contain offensive text.

**Rationale:** `multi-tenant-clans` already defines operator versus clan-admin boundaries and an audit log; reusing them avoids a parallel permission system.

### 5. Field integrations stay at existing core boundaries

The evaluator is called in the existing core functions for: admin settings/roles/members, auth login/profile/signup names, task categories, task create/update, list create/item add/item edit, meal plan upsert, holiday create/update, and calendar connection label. Password, password-reset, API key, and operator support-note paths are explicitly not wired in.

Field errors extend the existing error response with a stable `field` and `code` while keeping the top-level `error` string compatible. The message is generic family-friendly language and does not include the matched term.

**Rationale:** these cores already centralize trimming, uniqueness, and capability checks, so one call per write path covers HTTP and background callers.

### 6. Forward-only enforcement

Installing the schema or changing terms never scans or mutates existing user rows. Only a save operation evaluates text. Existing content becomes checked when a user edits and saves it.

Calendar cache rows are different: because they are displayed automatically without user edits, their title/location flags are refreshed during sync and when policy changes, while the raw synced value remains intact.

**Rationale:** the user explicitly chose to ignore existing content; automatic rewriting would be destructive and could hide legitimate family history.

### 7. External calendar masking at render time

Calendar sync stores raw event titles/locations plus per-field moderation flags. Dashboard and calendar renderers show a neutral placeholder when a field is flagged. Review or allowlisting is handled from the existing clan policy screen; after the term is allowlisted, flags refresh and the text displays normally.

**Rationale:** rejecting sync would hide legitimate appointments and desync from Google; masking protects the wall display without changing external data.

### 8. Rollout is reversible without data loss

Deployment adds tables, ships the default term list, wires the evaluator behind a configuration toggle, enables enforcement after tests pass, and only then advertises the policy in the UI. Rollback disables enforcement and leaves all stored content and policy rows intact.

**Rationale:** false positives are likely at first, so the operational cost of turning enforcement off must be low and non-destructive.

## Risks / Trade-offs

- [False positives block legitimate names or phrases] → whole-term matching, built-in category toggles, clan allowlist, generic error wording, and staged rollout.
- [Blocklist cannot understand context or novel slurs] → documented limitation, operator/clan extra terms, and no claim of semantic moderation.
- [Normalization creates false matches] → keep transformations conservative, unit-test known edge cases, and allowlist per clan.
- [Offensive raw text leaks into logs or errors] → return generic field errors only, never log evaluated values or matched terms.
- [Direct API clients bypass the UI] → server-core enforcement on every supported write plus parity tests calling routes directly.
- [Policy checks slow bulk writes] → cache effective policy per scope, cap text length for evaluation, and keep matching local.
- [Flagged calendar events hide useful information] → mask only the flagged field, preserve time/attendees, and allowlist false positives.
- [Policy roles depend on tenancy work] → use current single-admin scope first and switch to operator/clan scope when `multi-tenant-clans` lands.

## Migration Plan

1. Add `moderation_terms`, audit action support, and calendar flag columns/tables to `server/src/schema.ts`, generated migrations, and `d1-schema.ts`.
2. Seed the versioned built-in baseline terms and category metadata; do not scan or modify existing user rows.
3. Deploy the evaluator and `/api/moderation/check`, then wire server core writes and field-error responses.
4. Deploy client pre-checks, policy screens, and calendar masking only after server rejection is verified.
5. Enable enforcement with a configuration flag, monitor false-positive reports, and adjust operator/clan terms without data rewrites.
6. Rollback by disabling enforcement; remove schema only in a later deliberate cleanup if desired.

## Open Questions

- Exact built-in term categories and initial vocabulary; can be curated as data without changing specs or task structure.
