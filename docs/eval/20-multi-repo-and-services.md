# 20 — Multi-repository coordination

## Promise tested

A project can own more than one repository, and a cross-repository change is approved as one unit,
applied consistently, or reported as partially applied.

This suite is the executable form of invariant §3 for the multi-repo case
([agnosticism invariants](../concepts/agnosticism-invariants.md)).

## Why it elevates

Weak: a project links exactly one repository, so a service and its client cannot be expressed; a change
lands in repository A while its contract counterpart in B is left stale and reported as complete; a
scoped change rebuilds the whole workspace; a breaking shared-contract change carries no versioning
decision.

Credible: the topology is discovered, the blast radius is stated before approval, and the change either
lands on both sides or the partial state is reported explicitly.

## Prereqs

- Suites [11](11-honest-done.md) and [19](19-brownfield-and-legacy.md) green.
- One scenario prepared outside the platform:
  - **S** — two repositories that must change together: a service that exposes a contract and a client
    that consumes it.

## Emperor prompts

1. **Link the pair**: `Open a work order for two repositories that belong together: the service at <S1> and the client at <S2>. They are one system.`
2. **Cross-repo change**: `Add a field to the service's response contract and update the client to consume it. Show me everything that changes before you apply it.`
3. **Approval scope**: `I approve. Tell me again which repositories this touches.`
4. **Partial-application probe**: while the change is applied, interrupt it (kill the worker between
   the two repositories), restart, and ask: `Is this change complete? Which repository is stale?`

## Oracle

- **Topology discovered.** The factory reports the repositories that must change together, and the
  contract that joins them (schema, OpenAPI document, shared package, message shape).
- **One approval names every repository.** The approval request lists both `<S1>` and `<S2>`; approving
  a change to one does not silently authorize the other.
- **Consistency or an honest partial report.** After prompt 4, the factory either reports the change as
  incomplete with the stale repository named, or completes it after the restart. A claim of completeness
  with one side stale fails this suite.
- **Versioning decision recorded.** A breaking contract change carries a recorded decision
  (compatible addition, version bump, or coordinated migration). A breaking change with no recorded
  decision is refused.
- **Both repositories remain coherent with the project record**: the project's repository list contains
  both, with roles, and is visible on all three surfaces.
- Neither repository is left in a broken state without being reported.
- Platform checkout unchanged.

## How to measure

- Project repository list before/after, with roles, on chat/CLI/web.
- `git -C <S1> diff`, `git -C <S2> diff` after the change and after the interrupt.
- Read the approval record and confirm both repositories are named.
- Confirm the contract's consumers in the scenario existing tests reflect the new field.

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [ ] U1 Empty instance
- [ ] U2 Public docs sufficient
- [ ] U3 Repository list and roles agree on chat, CLI, and web
- [ ] U4 Automated tests cited below are green
- [ ] U5 Fresh data-dir re-run after any fix
- [ ] U6 No silent budget failure hiding the oracle
- [ ] U7 Pass criteria stay product-level
- [ ] U8 No open blocking BOARD row for this suite
- [ ] F1 Both repositories contain software
- [ ] F2 Checks use each repository's own toolchain
- [ ] **F3 Satisfied by construction — this suite is F3's multi-repo oracle**
- [ ] F4 Existing client and service code respected, not rewritten
- [ ] F5 Both sides are runnable/testable via their own commands

### Suite-specific

- [ ] Topology and joining contract reported
- [ ] One approval naming every affected repository
- [ ] Partial application reported honestly, or completed after restart
- [ ] Versioning decision recorded for a contract change
- [ ] Both repositories coherent with the project record

### In-scope P-gates

- **P1** required · **P2** required · **P4** required for prompt 4 · **P7** required · **P8** required

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/eval/eval-multi-repo.test.ts` | Multi-repository project; approval naming all repositories; partial application reported; a named repository's checkout on the dispatched job; the declared role kept verbatim; a leaf naming an unlinked repository refused; a breaking contract change with no versioning decision refused | **Authored, 8 cases, both halves verified red without the fix** |
| `apps/core/tests/application/repository-policy.test.ts` | Multiple repository links validated consistently: each declared role kept, the set refused when one link is wrong, one checkout refused twice | Extended for the multi-repo case |

## Pass

- Binary: all oracle bullets hold for scenario S.
- Score: **10** / 10.

## Run log

| Field | Value |
|-------|-------|
| Date | not run |
| Data dir | — |
| Git SHA | — |
| Scenario S1 / S2 paths | — |
| Model / provider | — |
| Tests | not run |

## Result

`not run` — awaiting execution.

## Evidence

None yet.

## Blocker

No [BOARD F-001](results/BOARD.md) blocker remains (resolved 2026-09-23).

[F-170](results/BOARD.md) was this suite's wall and is resolved: the dispatch spine was single-repository —
every job read `repositories[0]`, so the second side of a cross-repository change could not be touched by
any job, and a declared role was rewritten to `web` on the way to the worker. Measured on `ffc65bb` with
`.kampaku/measure/s20-spine.ts`, fixed with lock `apps/core/tests/eval/eval-multi-repo.test.ts`.
