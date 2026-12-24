# 19. Independent workspace change evidence

- **Document:** `19 — Independent workspace change evidence`
- **Kind:** `deliverable`
- **Tracking issue:** [#240](https://github.com/p-donoso/kampaku/issues/240)
- **Related documents:** [Execution assurance](../architecture/execution-assurance.md), [evidence decay](13-evidence-decay.md)
- **Last reviewed:** 2026-12-17

## Purpose

Worker mutation records can miss changes made by commands. Independent workspace observations
should expose discrepancies between reported changes and the files actually present at completion.
[Orunmila](https://github.com/RevSheggs/orunmila) illustrates the value of a separate filesystem witness.

## Outcome

Completion reports distinguish observed changes, unsupported claims and changes with unknown origin.
Required discrepancies prevent completion with an actionable explanation.

## Scope

### In scope

- Capture a baseline and final content inventory within the approved workspace scope.
- Reconcile additions, modifications, deletions and renames with tool records and reported paths.
- Persist observation boundaries, exclusions and limitations with the result.
- Enforce reconciliation at worker completion and expose the result to Core.

### Out of scope

- System-wide monitoring or attribution of every write to a process.
- Replacing behavioral verification or proving code correctness from file changes.
- Requiring a particular language, version control system or operating system.

## What exists now

The worker records paths from mutation tools and package installation in
[model-agent.ts](../../apps/worker/src/executor/model-agent.ts). Completion gates also check required
verification. These records alone cannot establish all filesystem changes made by shell commands.

## Definition of done

- [ ] Independent content comparison detects command writes and deletions within scope.
- [ ] Claimed changes absent from the final workspace and unexplained changes are reported distinctly.
- [ ] Required discrepancies block completion; legitimate command changes can be reconciled.
- [ ] Tests cover renames, excluded paths, concurrent changes and unavailable observations.
- [ ] Results retain scope and provenance without leaking file contents or crossing project boundaries.

## Gate

A worker integration test demonstrates both a shell write omitted from the report and a claimed
change absent from disk. Completion refuses unresolved required discrepancies and accepts a
reconciled change. This gate has not been measured yet.

## Software scope and invariants

Preserve [agnosticism](../concepts/agnosticism-invariants.md), project isolation, least privilege,
interruption safety and criterion-level evidence. File changes alone cannot satisfy behavior criteria.

## Design rules

- [ ] Bound observation to authorized workspace paths.
- [ ] Preserve existing quality gates and record uncertainty about attribution.
- [ ] Keep observations durable and avoid storing secrets.

## Work checklist

### Model and contracts

- [ ] Define bounded change observations and reconciliation results in the worker contract.

### Behavior

- [ ] Capture and compare inventories around execution and reconcile against mutation records.
- [ ] Apply completion policy and persist reasons in Core.

### Operator surfaces

- [ ] Show discrepancies and observation limits in completion reports.

### Evidence

- [ ] Add worker and Core regression tests and score the execution assurance suite.

## Risks and open decisions

- [ ] Choose exclusions for generated files and dependencies without hiding required artifacts.
- [ ] Define handling for concurrent writers and changes reverted before the final snapshot.

## Delivery record

Pending delivery. Record commit, tests, evidence and limitations at closure.
