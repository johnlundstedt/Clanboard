# content-moderation Specification

## Purpose

Defines how Clanboard prevents offensive or inappropriate language from entering clan-visible content and how policy exceptions and external calendar text are handled.

## Requirements

### Requirement: Blocked language is rejected on save

The system MUST reject any save of clan-visible user-authored text that matches the active language policy. A rejected save MUST NOT persist or partially update the affected value, and the user MUST receive a field-level error that identifies the field and asks for family-friendly language without revealing the matched term or policy details.

#### Scenario: Offensive task name is rejected

- **WHEN** a user submits a task name that matches a blocked term
- **THEN** the system rejects the save and shows a field-level family-friendly-language error
- **AND** no task or updated task name is persisted from that attempt

#### Scenario: Offensive text submitted through the API is rejected

- **WHEN** a caller bypasses the browser and submits blocked text directly to an API write
- **THEN** the system rejects the write with the same field-level result

### Requirement: The policy covers clan-visible user text

The language policy MUST apply to member names, clan names, role names, task categories, task names, task descriptions, list names, list item text, meal text, holiday names, family name, and calendar connection labels. Credentials, password-reset values, API keys, and private operator support notes MUST NOT be evaluated by this policy.

#### Scenario: Offensive list item is rejected

- **WHEN** a user adds a list item whose text matches a blocked term
- **THEN** the system rejects the item and leaves the list unchanged

#### Scenario: Password is not filtered

- **WHEN** a user chooses a password containing a blocked term
- **THEN** the system evaluates the password only against password policy and does not apply language moderation

### Requirement: Common evasions are normalized

Before evaluating text, the system MUST normalize case, repeated spacing, common leetspeak substitutions, and repeated characters so simple visual evasions of a blocked term are still detected. Normalization MUST NOT alter the value that is stored when the text is accepted.

#### Scenario: Leetspeak evasion is rejected

- **WHEN** a user submits a blocked term with common letter substitutions
- **THEN** the system rejects the write as blocked language

#### Scenario: Accepted text is stored unchanged

- **WHEN** a user submits acceptable text that requires normalization for evaluation
- **THEN** the original text is persisted without normalized substitutions

### Requirement: Policy terms are scoped and role-managed

The built-in baseline blocklist is versioned with the application. Instance operators MUST manage global blocked terms that extend it. Clan admins MUST manage extra blocked terms and an allowlist for their own clan. A clan allowlisted term MUST suppress a baseline or global match for that clan, and all policy records MUST be scoped so one clan cannot read or change another clan's terms.

#### Scenario: Clan allowlist resolves a false positive

- **WHEN** a clan admin allowlists a term that the global policy blocks
- **THEN** saves in that clan containing the term are allowed
- **AND** saves in other clans remain blocked

#### Scenario: Clan adds an extra blocked term

- **WHEN** a clan admin adds a term to that clan's extra blocked list
- **THEN** saves in that clan containing the term are rejected
- **AND** other clans are unaffected

#### Scenario: Foreign policy is not manageable

- **WHEN** a clan admin attempts to read or change another clan's policy terms
- **THEN** the system treats the terms as not found

### Requirement: Enforcement is forward-only

The system MUST NOT scan, rewrite, or delete existing stored content when the policy or built-in list changes. Saving an existing value after a policy change MUST be evaluated under the current policy.

#### Scenario: Existing content remains untouched after a policy update

- **WHEN** a new blocked term is added
- **THEN** rows already containing that term remain unchanged and readable

#### Scenario: Editing existing content is checked

- **WHEN** a user edits an existing value so that it contains a newly blocked term and saves it
- **THEN** the system rejects the save

### Requirement: External calendar text is masked when flagged

Read-only external calendar event titles and locations MUST be evaluated without blocking synchronization. When a field matches the active policy, the system MUST display a neutral placeholder for that field on clan screens and MUST allow an admin to allowlist a false positive so the text is shown again.

#### Scenario: Flagged event title is masked

- **WHEN** a synchronized calendar event title matches the active policy
- **THEN** the event remains synchronized
- **AND** its title is displayed as a neutral placeholder on clan screens

#### Scenario: Allowlisted event text is shown

- **WHEN** an admin allowlists a term that caused an external event field to be masked
- **THEN** that field is displayed normally for the clan

### Requirement: Policy changes are audited

The system MUST write an audit entry for every change to global or clan policy terms, including actor, action, scope, and old/new values. Rejected content saves MUST NOT create audit entries for the rejected content itself.

#### Scenario: Operator changes the global list

- **WHEN** an instance operator adds or removes a global blocked term
- **THEN** the system writes an audit entry with the operator, action, and term

#### Scenario: Admin changes a clan list

- **WHEN** a clan admin changes that clan's allowlist or extra blocked terms
- **THEN** the system writes an audit entry scoped to that clan
