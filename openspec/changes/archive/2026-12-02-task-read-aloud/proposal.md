# Proposal

## Why

Younger members can have tasks assigned before they can read. A tap-to-speak control on each task makes those assignments understandable without introducing a separate child account type or a second app.

## What Changes

- Add a speaker button to every full task row that reads the task name and its description aloud on click or tap.
- Use the browser's speech synthesis on the user gesture; do not add a server-side TTS service, audio assets, or a new client dependency.
- Add a clan-wide `speech_rate` setting in Admin settings, with a `1.0` default and a bounded range, used by all read-aloud playback in that clan.
- Read exactly the task text already shown to the user: name first, then description when present. Do not speak due dates, assignees, recurrence, category, review, or status badges.
- Hide the control when speech synthesis is unavailable. A second tap cancels or restarts playback, and speech is cancelled when the row unmounts or the user navigates away.
- Add server and client coverage for the setting and the playback control.
- No breaking changes.

## Capabilities

### New Capabilities

- `read-aloud`: On-demand spoken playback of clan task text, including the clan-wide speaking-rate configuration and graceful behavior on unsupported devices.

### Modified Capabilities

None.

## Impact

- Client: task row rendering in `client/src/modules/tasks/TasksPage.jsx`, a small speech helper, Admin settings UI, API wrapper, and icon-button styling.
- Server: `AdminSettings` read/update in `server/src/core/admin.ts` gains `speech_rate`; no schema migration is needed because the existing clan `settings` key/value table is used.
- APIs: existing admin settings endpoints gain one optional field; task payloads are unchanged.
- Dependencies: existing `lucide-react` speaker icon and the browser Web Speech API only.
- Operations: no new service, secret, storage bucket, or permission flow.
