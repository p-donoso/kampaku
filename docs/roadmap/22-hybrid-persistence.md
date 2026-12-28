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

The installation retains SQLite as its operational index. Explicitly bound local repositories
receive portable snapshots under `.kampaku/`. The project list imports folders and the project
summary manages binding. See [Data ownership](../architecture/data-ownership.md) for scope,
recovery and concurrency rules.

## Definition of done

- [x] Global operational state remains in the installation, with bound project data in the folder.
- [x] The ownership map distinguishes platform and project records.
- [x] Snapshot round trips preserve project identities and relationships.
- [x] Imported records are available through the existing project views.
- [x] Import validates ownership and conflicts before committing, and dirty writes recover on restart.
- [x] Verify a separate source installation and browser-connected destination.

## Gate

A folder round trip into a separate installation restores the full project in the UI while
global state remains local. The browser test imports a separately created installation and
checks work items, agents, wiki and journal. The test also checks the folder binding.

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

- [x] Validate ownership, reject conflicts and recover interrupted publication.
- [x] Persist and reload bound project records.

### Operator surfaces

- [x] Expose folder import and binding in the web UI with actionable errors.

### Evidence

- [x] Cover relocation, shared seats, credential refusal and recovery in automated tests.
- [x] Measure the browser gate with the isolated source fixture.

## Risks and open decisions

- [x] Use grouped version 2 JSON snapshots with checksums, atomic manifest replacement and a single writer per folder.
- [x] Reject duplicate identities and stage imports before the installation transaction.

## Delivery record

The ownership contract and folder round trip are covered by
`apps/core/tests/persistence/project-portability.test.ts`,
`apps/core/tests/persistence/project-folder.test.ts` and
`apps/web/tests/components/project-folder-controls.test.tsx` and
`apps/web/e2e/project-folder-persistence.spec.ts`.
