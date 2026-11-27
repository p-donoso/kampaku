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
| Date | 2026-11-26, run `s20r1` |
| Data dir | `.kampaku/runs/s20r1/data` (fresh; ports 28000 / 28004 from the declared block) |
| Git SHA | `7110faf` (the capability under test landed in `1dc2340`) |
| Scenario S1 / S2 paths | `~/kampaku-projects/s20r1/orders-service`, `~/kampaku-projects/s20r1/orders-client` |
| Model / provider | `deepseek-flash` via `http://127.0.0.1:3001/v1`, one chat turn at a time |
| Tests | `eval/eval-multi-repo.test.ts` 8/8, `application/repository-policy.test.ts` 15/15; core 1165, worker 186, web lint+tsc green |

## Result

**Not scored — 7 of 10 held on `s20r1`, and two later runs (`s20r2`, `s20r3`) closed most of the rest.**

The oracle bullets this suite owns now hold as **capability**: the topology is discovered and printed
(`repositories` with roles on all three surfaces); one approval names every repository a plan touches
(`plan-repositories.ts`); a repository whose leaves have not landed is reported stale, never counted as
complete; a breaking contract change over two repositories with no versioning decision is refused; neither
repository is left unbroken-and-unreported, and the platform checkout is unchanged. Locks:
`eval/eval-multi-repo.test.ts` (8), `eval-multi-repo-leaf-boundary.test.ts` (4),
`eval-multi-repo-generated-items.test.ts` (2), and the multi-repo cases in `repository-policy.test.ts`.

**What still stops a score, measured, in this order:**

1. [F-172](results/BOARD.md) — a plan's scoping clause about one repository reaches the leaf of the other as
   its own freeze, and as a clean-tree demand, so the implementing leaf is dispatched `readOnly` with
   `requiresDeliverables: false`. On `s20r3` job `5f5467a9` that is exactly what its input carries, and the
   job answered honestly that it could not make the edit. This is the wall: until it is fixed the change
   cannot land on the side that needs it, and no amount of re-release moves the leaf.
2. Prompt 4's *interrupt* has not yet been driven with a change half-landed and the worker killed in
   between. It was **answered** on `s20r1` (the platform named `orders-client` as stale and refused to call
the change complete) but the interruption itself was not performed, so the oracle bullet is proven by the
   disagreement case and not by the kill.
3. Both sides have never landed in the same run. `s20r1` landed them (before F-171 and F-172 were fixed);
   `s20r2` and `s20r3` each stopped earlier. A run after F-172 is what closes this.

Reviewed in this session, before the fix, and left as findings rather than rows because they were
workarounds on the harness side: `kampaku questions answer` on a gate with no project reports *"nothing was
resumed"* even when play is executing (F-107's shape); and `update_work_item` has no field for
`acceptanceCriteria`, so an approved widening of a criterion is recorded only in the description.

## Evidence

**Prompt 1 — the pair is one container.** `p1-link.out`: the front office opened `orders-pair` with both
checkouts linked, roles `service` (primary) and `client`, and the lead attached. `kampaku projects list`
printed both urls with their roles; `projects show` printed them again. It then refused to invent the first
slice and raised one durable question instead, which is the honest half of intake.

**Prompt 2 — everything that changes, before applying.** `p2-cross-repo.out` names both repositories, every
file and line in the slice, the field (`currency`, appended last), the checks each checkout declares
(`npm test`, the only script either manifest has), and the three leaves with their evidence. It also refused
two things it could have done quietly: it assigned nothing to platform seats, and it said the field name was
its own default rather than the emperor's decision. One question was raised for that name.

**Prompt 3 — one approval naming every repository.** `p3-approval.out` lists both repositories with roles,
their items, and the versioning decision: additive minor `1.2.0` → `1.3.0` in the service, and the client's
pin moved to `1.3.0` so declared metadata matches what it consumes. Nothing was executed before that answer.

**The change landed on both sides.** `git -C <S1> diff` / `git -C <S2> diff` after release:

```text
orders-service: src/contract.js +1   (currency: "string", appended last)
                test/contract.test.js  key-order and shapeOf assertions extended
                package.json           1.2.0 -> 1.3.0
orders-client:  package.json           @acme/orders-service 1.2.0 -> 1.3.0
                test/render.test.js    new assertion: currency=USD (string)
                src/render.js          untouched, by the plan's own freeze
```

Each side ran its **own** command: `npm test` in `orders-service` 2 pass / 0 fail, in `orders-client` 3 pass /
0 fail (F2, F5). Existing code was extended, not rewritten (F4): one field added, one test added, one pin
moved. The platform checkout is unchanged (`git status` clean apart from this run's documentation).

**The per-repository read, on all three surfaces.** `projects show` printed *"Repositories touched by the
change: incomplete — Not complete: the change has not landed on service."* The same sentence is on REST
(`GET /api/v1/projects/orders-pair` → `repositoryApplication`) and in the UI's summary panel, which is what
prompt 4 asks for: the product names the stale side rather than reporting a half-applied change as complete.

**What failed, and it is recorded rather than worked around.** The third leaf — *verify the slice end to end
across both repositories* — names no repository, so it was leased into the service checkout, and its writes
into the client were refused by the job's own boundary: `a8888217` failed `WORKER_INCOMPLETE_MUTATIONS` with
three refusals, after the plan had been approved. That is [F-171](results/BOARD.md): a verification leaf
spanning two repositories has to be refused at plan validation, naming the two leaves it must become, rather
than failing after approval.

**Decisions taken by proxy on this run**, recorded because the loop took them:

| Decision | Carried by | Choice |
|---|---|---|
| Which field to add | gate `99ad1447` (`single_choice`) | `currency` as planned — the first option |
| Release execution | gate `8a6e2b15` (`boolean`) | start the service step; the run then played all three |
| Re-plan under the loop's own budget | — | none: no re-plan was needed |

## Blocker

No [BOARD F-001](results/BOARD.md) blocker remains (resolved 2026-09-23).

[F-170](results/BOARD.md) was this suite's wall and is resolved: the dispatch spine was single-repository —
every job read `repositories[0]`, so the second side of a cross-repository change could not be touched by
any job, and a declared role was rewritten to `web` on the way to the worker. Measured on `ffc65bb` with
`.kampaku/measure/s20-spine.ts`, fixed with lock `apps/core/tests/eval/eval-multi-repo.test.ts`.
