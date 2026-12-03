# Proposal

## Why

Prospective customers need a safe, always-available Clanboard instance to explore without signing up or risking production data. A short reset cycle keeps the demo clean after visitors change tasks, lists, or settings.

## What Changes

- Add an isolated demo deployment at `demo.clanboard.app` with its own D1 database, R2 bucket, secrets, and canonical `SITE_URL`.
- Seed the demo with the Fraser clan and five members: Claire, Jamie, Brianna, William, and Frances.
- Provide one shared demo owner login using `demo@clanboard.app` and a fixed demo password.
- Add deterministic demo data: age-appropriate chores, separate shopping lists for Walmart, Costco, Target, and CVS, and a healthy meal plan for the current week.
- Add a SQL reset script that deletes existing demo data and reinserts the complete baseline.
- Run the reset every six hours from a demo-only Cloudflare cron schedule.
- Add tests and a repeatable local command to verify the reset script against SQLite.

## Capabilities

### New Capabilities

- `demo-environment`: Hosting, login, seeded content, and periodic reset behavior for the public demo instance.

### Modified Capabilities

None.

## Impact

- `server/wrangler.toml`: demo environment bindings, `SITE_URL`, and six-hour cron trigger.
- `server/src/worker.ts`: scheduled reset branch and demo-mode guards.
- `server/src/core/config.ts`: demo reset configuration.
- SQL seed source and generated embedded SQL for Worker execution.
- Demo deployment documentation and reset verification tests.
- No production database, production credentials, or existing tenant behavior changes.
