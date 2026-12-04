# Tasks

## 1. Seed avatars in the demo reset

- [x] 1.1 Add `photo_url` to the users insert in `server/sql/demo-reset.sql`, setting `/demo/avatars/Claire.png`, `/demo/avatars/Jamie.png`, `/demo/avatars/Brianna.png`, `/demo/avatars/William.png`, and `/demo/avatars/Frances.png` for users 1-5; verify each path matches a file in `client/public/demo/avatars/` with the same capitalization
- [x] 1.2 Regenerate `server/src/db/demo-reset-sql.ts` with `npm run db:gen-demo-reset` (in `server/`) and verify the generated string contains all five avatar paths
- [x] 1.3 Extend `server/test/demo-reset.test.ts` to assert each member's `photo_url` after a reset, and that a member whose `photo_url` was changed or set to NULL gets the seeded path back after the next reset; verify the demo reset tests pass

## 2. Keep demo avatars out of the PWA precache

- [x] 2.1 Add `globIgnores: ["demo/**"]` to the Workbox options in `client/vite.config.js`; run the client build and verify `dist/demo/avatars/*.png` exist and no `demo/` entry appears in the generated service-worker precache manifest
- [x] 2.2 Track the images in `client/public/demo/avatars/` in git and verify `git status` shows them as added

## 3. Integration check

- [x] 3.1 Run `npm run db:demo-reset` against a local database, sign in with the demo credentials, and verify all five members show their avatar images (not initials) wherever avatars appear, with the images loading from `/demo/avatars/`
- [x] 3.2 Run the server typecheck and full server test suite and verify both pass

## Workflow follow-up

- Archive `demo-environment-reset` before archiving this change, since this change adds requirements to the `demo-environment` capability it introduces.
