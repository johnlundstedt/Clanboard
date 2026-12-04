# read-aloud Specification

## Purpose

Provides on-demand spoken playback of clan task text so pre-readers can understand their assignments without depending on another person to read them.

## Requirements

### Requirement: Tasks can be read aloud on demand

Every task row that displays task text SHALL expose an on-demand read-aloud control when the device supports spoken output. Activating it MUST speak the task name followed by the description, and MUST not speak due dates, assignees, recurrence, category, review, or status metadata.

#### Scenario: Task with a description is read aloud

- **WHEN** a user activates the speaker control on a task with a name and description
- **THEN** the system speaks the task name followed by the description
- **AND** the system does not speak metadata badges or assignee names

#### Scenario: Task without a description is read aloud

- **WHEN** a user activates the speaker control on a task that has no description
- **THEN** the system speaks the task name only

#### Scenario: Repeated activation

- **WHEN** a user activates the speaker control while speech for that task is already in progress
- **THEN** the system stops the current speech before starting that task from the beginning
- **AND** overlapping speech from the same control is not left running

#### Scenario: Spoken output is unavailable

- **WHEN** the device does not support spoken output
- **THEN** the system does not offer a read-aloud control on task rows
- **AND** existing task interactions remain unchanged

### Requirement: Speaking rate is configured per clan

A clan admin SHALL be able to set one speaking rate for all read-aloud playback in that clan. The setting MUST be bounded, MUST default to normal speed when unset or invalid, and MUST be applied to every task spoken in that clan.

#### Scenario: Admin sets a slower rate

- **WHEN** a clan admin saves a speaking rate slower than normal
- **THEN** read-aloud playback for tasks in that clan uses the saved rate

#### Scenario: Missing or invalid rate

- **WHEN** a clan has no saved speaking rate or the stored value is outside the supported range
- **THEN** read-aloud playback in that clan uses normal speed

#### Scenario: Rate is clan-scoped

- **WHEN** a clan admin changes the speaking rate for one clan
- **THEN** read-aloud playback in other clans continues to use their own saved rate or the default

### Requirement: Read-aloud control is identifiable

The read-aloud control MUST be reachable by click, tap, and keyboard, and MUST identify the task it speaks without relying on color or icon shape alone.

#### Scenario: Keyboard activation

- **WHEN** a keyboard user focuses the read-aloud control for a task
- **THEN** the control's accessible name identifies that task
- **AND** activating it speaks the same text as a click or tap

#### Scenario: Speech ends with the view

- **WHEN** the user navigates away or the spoken task row is removed before playback finishes
- **THEN** the system stops the in-progress speech
