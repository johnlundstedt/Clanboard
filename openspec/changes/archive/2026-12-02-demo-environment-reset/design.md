# Design

## Context

The Worker already has a 15-minute scheduled handler in `server/src/worker.ts` and one cron trigger in `server/wrangler.toml`. Schema is embedded for Workers in `server/src/db/d1-schema.ts` because Workers cannot read local files. Boot code seeds default roles, modules, categories, and lists only when their tables are empty. See `proposal.md` for motivation and `specs/demo-environment/spec.md` for required behavior.

## Goals / Non-Goals

**Goals:**

- Keep demo data completely separate from production data.
- Make the baseline repeatable from one SQL source of truth.
- Restore the baseline every six hours without manual intervention.
- Let any visitor sign in with one published owner account and explore normally.
- Verify the exact SQL reset locally against SQLite.

**Non-Goals:**

- Per-visitor demo accounts or saved visitor state across resets.
- Read-only demo mode; visitors may change data until the next reset.
- Social sign-in, outbound email, billing checkout, or operator tools in the demo.
- A configurable reset interval UI; the first interval is fixed at six hours.
- Sharing production D1, R2, secrets, or canonical URLs with the demo.

## Decisions

- **Separate Wrangler environment instead of a demo clan in production.** Use `env.demo` with its own D1 database, R2 bucket, secrets, route, and `SITE_URL = "https://demo.clanboard.app"`. This makes destructive resets safe and keeps billing identities isolated. Alternative: a hidden clan in production; rejected because a SQL-wide reset would be too risky and billing/email state could leak into customer data.
- **Explicit environment config.** Add demo-only flags such as `DEMO_MODE` and `DEMO_RESET_ENABLED`, plus the expected reset cron expression. Wrangler vars are not inherited across environments, so the demo environment declares all values explicitly. The scheduled handler branches on the configured cron expression and on the demo flags before running the reset.
- **Six-hour cron with the existing frequent schedule retained.** Declare both `*/15 * * * *` and `0 */6 * * *` in the demo environment. The frequent schedule continues module jobs; the six-hour schedule performs only the reset. Alternative: check elapsed time on every 15-minute run; rejected because it adds stateful scheduling logic for no benefit.
- **SQL script as the source of truth.** Store the reset in a new SQL file under `server/sql/`, then generate an embedded TypeScript module in `server/src/db/` using the same pattern as `d1-schema.ts`. This keeps one auditable script for both local SQLite verification and deployed D1 execution.
- **Child-first deletes, then fixed-ID inserts.** The script deletes tenant rows in dependency-safe order and reinserts deterministic rows with fixed IDs: clan 1, users 1-5, roles, role modules, modules, task categories, tasks, assignees, store lists, list items, and meal plan rows. Alternative: delete only visitor-created rows; rejected because it cannot reliably restore edited or deleted baseline rows.
- **Seed a fully usable tenant.** The script sets `operational_status = active`, a non-expiring billing state, `onboarding_completed_at`, a verified billing identity, role/module access, default task categories, and the shared owner login. This prevents boot seeders and status gates from rewriting or locking the demo.
- **Published fixed credentials.** Claire is the owner and signs in with `demo@clanboard.app` / `Demo1234!`; the SQL contains the matching bcrypt hash. Social identity and email verification rows are not seeded. Alternative: social-only login; rejected because the demo must work without third-party configuration or email delivery.
- **Deterministic family data with relative dates.** Seed Claire, Jamie, Brianna, William, and Frances with first-name-only labels and the same roles each reset, and name the clan `Fraser` (`clans.name`, which Admin → Basic Settings edits). Use the requested birthday month/day values while choosing years relative to reset time so the family keeps the same ages. Generate task due dates and meal plan dates from SQLite `date('now', ...)` so the content always covers the current week, with breakfast, lunch, dinner, and snack entries for every day. Include two non-recurring tasks due today per member, one completed and one outstanding, while some chores are completed or require adult review to make dashboards meaningful.
- **Reset verification test.** Add a focused server test that applies schema, inserts visitor-like edits, runs the reset SQL, and asserts the Fraser baseline, counts, credentials, relative dates, and idempotence. Deployed behavior is the same script, so local verification covers the data contract.

## Risks / Trade-offs

- **Accidental reset outside demo** → require both environment flags and the exact demo cron expression before executing the SQL; production has no demo cron or flags.
- **Partial reset after a statement failure** → use D1 batching where available and structure the script as delete-then-insert with fixed IDs; verify idempotence locally.
- **Foreign key or unique index conflicts** → delete child tables before parents, use fixed IDs, and seed only one clan with the known demo email.
- **Boot seeders altering the baseline** → seed non-empty roles, categories, lists, settings markers, and onboarding completion so existing "seed only when empty" paths are inert.
- **Stale visitor sessions after reset** → accepted for the shared demo account; fixed user IDs make a valid session continue into the restored baseline.
- **Orphaned uploaded files after reset** → SQL resets all database references and the demo uses a dedicated R2 bucket, so orphaned objects are not visible in the restored demo; bucket lifecycle cleanup can be added later if needed.
- **Bcrypt hash checked into the repository** → accepted because the password is intentionally public and demo-only; no production credential is included.
- **Cron drift or missed execution** → monitor the demo deployment and keep the local reset command available for manual recovery.

## Migration Plan

- Create dedicated demo D1 and R2 resources and configure DNS for `demo.clanboard.app`.
- Add the `env.demo` block with bindings, vars, secrets, route, and both cron expressions.
- Add the SQL reset source, generated embedded SQL, config flags, cron branch, docs, and tests.
- Deploy migrations and generated schema to the demo environment first, then deploy the Worker.
- Run the reset once after deployment and sign in with the published credentials to verify the visible baseline.
- Rollback by removing the demo cron or disabling `DEMO_RESET_ENABLED` in `env.demo`; production requires no rollback because it is untouched.

## Open Questions

None.
