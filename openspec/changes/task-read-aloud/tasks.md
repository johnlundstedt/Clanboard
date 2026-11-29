# Tasks

## 1. Clan speaking-rate setting

- [x] 1.1 Add `speech_rate` to the server admin settings read/update path with a `1.0` default and inclusive `0.5`-`1.5` clamp; verify server tests cover round-trip, missing/invalid values, out-of-range values, and clan isolation.
- [x] 1.2 Expose the setting through the admin settings API and client API wrapper; verify the targeted route/core tests and server typecheck pass.

## 2. Read-aloud client helper

- [x] 2.1 Add a client speech helper that detects spoken-output support, builds text from task name plus optional description, applies the clan rate, and cancels before replay; verify client tests cover name-only, name-plus-description, and repeated activation.
- [x] 2.2 Ensure the helper cancels playback on unmount or view change and never starts speech without a direct user action; verify cleanup tests and client build pass.

## 3. Task row speaker control

- [x] 3.1 Add a speaker icon button to every full task row with an accessible name containing the task name and wiring to the speech helper; verify client tests assert the control is present, focusable, and hidden when unsupported.
- [x] 3.2 Keep the control out of the overflow menu and leave compact dashboard child summaries unchanged; verify client tests and build confirm the row and dashboard behavior remain intact.

## 4. Admin settings UI and documentation

- [x] 4.1 Add a speaking-rate field to Admin settings that saves through the settings API and shows the default when unset; verify client tests cover save, invalid input fallback, and clan-scoped behavior.
- [x] 4.2 Document the read-aloud control and clan speaking-rate setting in `docs/spec.md`; verify the documentation matches the shipped behavior and contains no removed tenant-URL guidance.

## 5. Integration verification

- [x] 5.1 Run full verification: `npm run typecheck && npm test` in `server/`, and `npm test && npm run build` in `client/`; verify all commands pass.
- [x] 5.2 Complete a manual smoke check of a task with and without a description, a changed clan rate, and a browser without speech support; verify the spoken text, rate, fallback, and cleanup match the spec.
- [x] 5.3 Run `openspec validate task-read-aloud --strict`; verify the change is valid and all tracked tasks are complete.

## Workflow follow-up

- Archive the change after review requirements are satisfied.
- Verify the archived result.
