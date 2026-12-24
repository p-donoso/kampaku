# 22. Hybrid platform and project persistence

- **Document:** `22 — Hybrid platform and project persistence`
- **Kind:** `deliverable`
- **Tracking issue:** [#243](https://github.com/p-donoso/kampaku/issues/243)
- **Related documents:** [Data ownership](../architecture/data-ownership.md), [Project context](06-project-context.md), [Project agent roster](08-project-agent-roster.md)
- **Last reviewed:** 2026-12-21

## Purpose

Keep the script installation's operational state global while making each project's Kampaku
state portable with its working folder. Operators should be able to reopen a project with its
history and context intact.

## Outcome

The script installation retains global platform persistence in its installation directory.
Project-owned information persists in a `.kampaku/` directory inside the worked project.
Importing a project folder restores its information and displays the complete project in the UI.

## Scope

### In scope

- Define the boundary between global installation state and project-owned state.
- Persist project identity, work orders and work items, agents and project assignments, journal,
  wiki, evidence, questions, blockers, reports and other project-owned records in `.kampaku/`.
- Support folder import, validation, restoration and full UI access to imported project records.
- Define migration from existing global project records and safe recovery from interrupted imports.

### Out of scope

- Moving platform configuration or installation-wide operational state into project folders.
- Copying source repositories or secret values into project state.
- Implementing synchronization between independently edited copies of a project.

## What exists now

[Core configuration](../../apps/core/src/config.ts) resolves `KAMPAKU_DATA_DIR` with a
`~/.kampaku` default and uses `kampaku.db` beneath it. The current
[data ownership document](../architecture/data-ownership.md) assigns project records to runtime
persistence. The folder-based project boundary and complete import remain future work.

## Definition of done

- [ ] Script installations retain global operational state in the installation directory, with
  project data stored under the worked project's `.kampaku/` directory.
- [ ] A documented ownership map covers all persisted records and distinguishes global settings,
  provider credentials and platform operations from project records and opaque secret references.
- [ ] Project records survive restart and folder relocation with identities, relationships,
  history and provenance preserved.
- [ ] Importing a project folder restores its records and makes all project information accessible
  in the UI, including work orders, agents and journal.
- [ ] Migration and import handle invalid data, conflicting identities and interruption without
  silent data loss or cross-project disclosure.
- [ ] Automated tests cover global isolation, migration, relocation, complete import and UI
  visibility, including failure cases.

## Gate

A folder round trip into a separate installation restores the full project in the UI while
global state remains local to each installation. This gate has not been measured.

## Software scope and invariants

Preserve [agnosticism](../concepts/agnosticism-invariants.md), project isolation, least privilege,
durable state and evidence provenance. The `.kampaku/` directory must work across project
languages and architectures.

## Design rules

- Keep one authoritative owner for each record and define references across the boundary.
- Exclude credentials and secret values from portable project data.
- Make incomplete imports and unsupported schema versions visible to the operator.

## Work checklist

### Model and contracts

- [x] Define ownership, portable schema versions and identity rules.

### Behavior

- [ ] Design migration, import validation, conflict handling and recovery.
- [ ] Persist and reload project data without crossing project boundaries.

### Operator surfaces

- [ ] Expose folder import and complete project views with actionable errors.

### Evidence

- [ ] Verify the round trip and failure cases with automated tests and update the relevant evals.

## Risks and open decisions

- [ ] Choose the on-disk representation and concurrency rules for project state.
- [ ] Define duplicate identity handling and migration rollback before enabling import.

## Delivery record

The initial ownership registry and versioned manifest contract are covered by
`apps/core/tests/persistence/project-portability.test.ts`. No export, import or migration is active yet.
