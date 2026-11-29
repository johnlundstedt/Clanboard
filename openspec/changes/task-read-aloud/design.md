# Design

## Context

Task rows are rendered as full cards in `client/src/modules/tasks/TasksPage.jsx`, while dashboard child summaries are compact whole-row buttons that hide task names on narrow screens. Clan settings are stored as strings in the existing `settings` table and exposed through the admin settings API. The client has no audio, speech, localization, or TTS dependency; `lucide-react` already provides a speaker icon. See `proposal.md` for motivation.

## Goals / Non-Goals

**Goals:**

- Put an immediate read-aloud affordance on every full task row.
- Speak the task name and optional description with the device's voice.
- Use one clan-wide speaking rate from Admin settings.
- Keep playback safe to repeat, interrupt, and clean up when the view changes.

**Non-Goals:**

- Per-member or pre-reader flags, child-specific task views, or controls inside compact dashboard summaries.
- Server-side text-to-speech, generated audio files, new client dependencies, or new permissions.
- Voice pickers, language settings, translation, queued narration, or automatic playback.
- Changes to the task schema or task API payloads.

## Decisions

### Client-owned playback

Use a small client helper around the browser speech interface. Playback starts only from a click or tap, so it fits user-gesture autoplay rules and needs no permission prompt.

Alternatives rejected: a server TTS endpoint would add an external service, secrets, cost, and a new failure mode; an audio library would add a dependency without improving the single-utterance use case.

The helper builds the spoken text as `task.name` plus `task.description` when present, applies the clan rate, and exposes capability detection plus cancel/stop control. It does not fetch or synthesize any text beyond what the row already displays.

### Button placement

Place the speaker button in the task row beside the task icon and name, not in the overflow menu. Young children and touch users get a visible, immediate target, and the button stays available even when edit/skip actions are gated by permissions.

Compact dashboard child rows are left unchanged: they are already clickable as a whole, do not expose per-task actions, and hide their task-name list on phones.

### Clan-wide rate setting

Add `speech_rate` to the admin settings object and persist it as a string in the existing clan-scoped `settings` table. Normalize on read and write to a number in the inclusive range `0.5` to `1.5`; missing, malformed, or out-of-range values resolve to `1.0`.

The browser selects the voice from its own locale and installed voices. Storing an exact voice was rejected because voice identifiers differ between devices and a voice chosen by an admin may not exist on a child's device.

### Playback lifecycle

Cancel any active utterance before starting a new one so repeated taps never overlap. Cancel on unmount and when the task list is replaced, such as after navigation or a refresh that removes the row. The control uses a recognizable icon plus an accessible name containing the task name, and remains a real button for keyboard activation.

## Risks / Trade-offs

- Device voice quality and availability vary widely -> use the browser default voice and hide the control when spoken output is unsupported.
- Browser speech implementations can have quirks around long text and voice loading -> keep the utterance to name and description, and use cancel/restart rather than a queue.
- A clan-wide rate cannot serve every listener -> admins get one simple control; per-member overrides are deliberately out of scope.
- Legacy task text may predate the language policy -> speak only text already shown in the row; this change does not reveal or generate new content.
- A rate setting may outlive a rollback -> the stored key is inert unless the client reads it, so rollback requires no data cleanup.

## Migration Plan

- No database migration: use the existing clan `settings` key/value table.
- Deploy the server setting first; clients tolerate a missing or invalid rate by using `1.0`.
- Deploy the client speaker control and Admin settings field after the server accepts the setting.
- Rollback by removing the client control and setting field; no stored data must be deleted.
