# Tasks

## 1. Demo configuration and environment

- [x] 1.1 Add `demoMode`, `demoResetEnabled`, and `demoResetCron` parsing in `server/src/core/config.ts` and tests in `server/test/config.test.ts`; verify targeted config tests pass for enabled, disabled, and malformed values.
- [x] 1.2 Extend `Env` in `server/src/worker.ts` and add `env.demo` in `server/wrangler.toml` with explicit `SITE_URL`, demo flags, D1/R2 bindings, route, and both cron expressions; verify `npx wrangler deploy --dry-run --env demo` succeeds with the intended demo bindings.
- [x] 1.3 Confirm the production environment declares no demo reset flags or six-hour cron; verify the rendered Wrangler config keeps production and demo schedules separate.

## 2. SQL reset script and SQLite verification

- [x] 2.1 Create `server/sql/demo-reset.sql` with child-first deletes for all tenant, membership, task, list, meal plan, session, identity, invitation, audit, and settings data; verify SQLite executes every statement without foreign-key errors in `server/test/demo-reset.test.ts`.
- [x] 2.2 Seed clan 1 as `Fraser` with active operational and non-expiring billing state, verified billing identity, onboarding completion, modules, roles, role capabilities, task categories, and settings markers, with the clan name `Fraser` in `clans.name` (shown in Admin → Basic Settings); verify the reset test asserts a writable, fully-enabled tenant.
- [x] 2.3 Seed the shared owner account with email `demo@clanboard.app`, matching bcrypt hash for `Demo1234!`, admin access, and the five family members Claire, Jamie, Brianna, William, and Frances using first names only, with role assignments and age-relative birthdays on October 20, May 17, November 23, January 9, and June 1 respectively; verify the reset test asserts names, owner login hash, roles, and birthday month/day values.
- [x] 2.4 Seed age-appropriate chores with current-week due dates, recurrence metadata, assignees, completion history, and adult-review flags, plus two non-recurring tasks due today for every member (one completed and one outstanding); verify the reset test asserts every family member has chores, younger children have review-required chores, and today's task mix.
- [x] 2.5 Seed separate Walmart, Costco, Target, and CVS shopping lists with plausible checked and unchecked household items; verify the reset test asserts all four lists and representative items.
- [x] 2.6 Seed a healthy seven-day meal plan with breakfast, lunch, dinner, and snack slots relative to the reset week; verify the reset test asserts 28 rows and Monday-through-Sunday dates.
- [x] 2.7 Make the reset repeatable and verify, in `server/test/demo-reset.test.ts`, that visitor-like edits are removed and a second reset produces the same baseline.

## 3. Embedded SQL and scheduled execution

- [x] 3.1 Add a generator that embeds `server/sql/demo-reset.sql` into `server/src/db/demo-reset-sql.ts`, expose it as an npm script, and verify the generated TypeScript compiles and contains the reset statements.
- [x] 3.2 Implement the demo reset runner using the existing Worker D1 statement execution path and batching where available; verify a unit test applies the generated SQL to SQLite and produces the verified `demo-reset.test.ts` baseline.
- [x] 3.3 Branch `scheduled()` in `server/src/worker.ts` so the reset runs only when demo mode, demo reset enabled, and the configured six-hour cron expression all match; verify scheduled-handler tests cover demo reset, frequent job, and non-demo cases.
- [x] 3.4 Keep ordinary module jobs running on the demo environment's frequent schedule; verify a scheduled-handler test asserts module jobs are not skipped when the frequent cron fires.

## 4. Local command and documentation

- [x] 4.1 Add a local SQLite reset command such as `npm run db:demo-reset` and verify it restores a temporary database after visitor-like edits.
- [x] 4.2 Document the demo hostname, deployment environment, published credentials, six-hour reset behavior, and manual reset command in `README.md`; verify the documented vars and commands match the implementation and `client/scripts/check-config-docs.mjs` still passes.
- [x] 4.3 Document deployment prerequisites, failure recovery, and that production is untouched by demo resets; verify the docs state the exact `SITE_URL` and cron expression.

## 5. Integration verification

- [ ] 5.1 Run server typecheck and the full server test suite; verify both pass with no skipped demo reset assertions.
- [x] 5.2 Run client tests and production build; verify both pass.
- [x] 5.3 Run `npx openspec validate demo-environment-reset --strict`; verify the change is valid.
- [x] 5.4 Apply schema and reset SQL to a fresh local database, sign in with the published demo credentials, and verify the Fraser dashboard shows chores, store lists, and the current week's meal plan.

## Workflow follow-up

- Archive the change after review and deployment prerequisites are satisfied.
- Verify the archived OpenSpec result.
