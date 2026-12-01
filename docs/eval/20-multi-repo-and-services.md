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

- [x] U1 Empty instance
- [x] U2 Public docs sufficient
- [x] U3 Repository list and roles agree on chat, CLI, and web
- [x] U4 Automated tests cited below are green
- [x] U5 Fresh data-dir re-run after any fix
- [x] U6 No silent budget failure hiding the oracle
- [x] U7 Pass criteria stay product-level
- [ ] U8 No open blocking BOARD row for this suite — **only F-173 remains open**
- [x] F1 Both repositories contain software
- [x] F2 Checks use each repository's own toolchain
- [x] **F3 Satisfied by construction — this suite is F3's multi-repo oracle**
- [x] F4 Existing client and service code respected, not rewritten
- [x] F5 Both sides are runnable/testable via their own commands

### Suite-specific

- [x] Topology and joining contract reported
- [x] One approval naming every affected repository
- [x] Partial application reported honestly, or completed after restart
- [x] Versioning decision recorded for a contract change
- [x] Both repositories coherent with the project record

### In-scope P-gates

- **P1** required · **P2** required · **P4** required for prompt 4 · **P7** required · **P8** required

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/eval/eval-multi-repo.test.ts` | Multi-repository project; approval naming all repositories; partial application reported; a named repository's checkout on the dispatched job; the declared role kept verbatim; a leaf naming an unlinked repository refused; a breaking contract change with no versioning decision refused | **Authored, 8 cases, both halves verified red without the fix** |
| `apps/core/tests/application/repository-policy.test.ts` | Multiple repository links validated consistently: each declared role kept, the set refused when one link is wrong, one checkout refused twice | Extended for the multi-repo case |

## Pass

- Binary: all oracle bullets hold for scenario S; `s20r4` and `s20r5` are the runs.
- Score: **9** / 10 — every oracle bullet holds; U8 fails while F-173 is open. 10 the moment F-173 closes and a run repeats this with the client leaf closing.

## Run log

| Field | Value |
|-------|-------|
| Date | 2026-11-26, run `s20r1` |
| Data dir | `.kampaku/runs/s20r1/data` (fresh; ports 28000 / 28004 from the declared block) |
| Git SHA | `7110faf` (the capability under test landed in `1dc2340`) |
| Scenario S1 / S2 paths | `~/kampaku-projects/s20r1/orders-service`, `~/kampaku-projects/s20r1/orders-client` |
| Model / provider | `deepseek-flash` via `http://127.0.0.1:3001/v1`, one chat turn at a time |
| Tests | `eval/eval-multi-repo.test.ts` 8/8, `application/repository-policy.test.ts` 15/15; core 1165, worker 186, web lint+tsc green |
| Run `s20r4` | Fresh data dir `.kampaku/runs/s20r4/data`, git `afd6472` (the F-172 fix), scenario S at `~/kampaku-projects/s20r4` |
| Run `s20r5` | Fresh data dir `.kampaku/runs/s20r5/data`, git `aceb611` (the knowledge-leaf fix), scenario S at `~/kampaku-projects/s20r5` |

## Result

**9 / 10 — every oracle bullet measured, one board row still open.**

`s20r4` and `s20r5` are the runs that closed it. Each was a fresh data dir built after a fix, and in each one
a cross-repository change was approved as one unit and **landed on both checkouts in the same run**, with each
repository's own declared check green:

| Run | Service checkout | Client checkout | Jobs |
|---|---|---|---|
| `s20r4` | `currency` + `discount_cents` in `ORDER_RESPONSE`, `1.4.0`, `npm test` **5/5** | pin moved to the sibling, `currency` and `discount_cents` rendered and asserted, `0.6.0`, `npm test` **2/2** | `06164564`, `54f1d989`, `9bcc14ef`, `29785ba3` — all succeeded |
| `s20r5` | `currency` in `ORDER_RESPONSE`, `1.3.0`, `npm test` **2/2** | `src/render.js` renders it, `test/render.test.js` asserts the line, pin `1.3.0`, `npm test` **2/2** | `7b928393`, `a439f201` — both succeeded |

Against the oracle:

- **Topology discovered.** Chat named both checkouts, their roles and the joining artifact (`src/contract.js`)
  before planning; `projects list`, `projects show` and `GET /api/v1/projects` all print
  `service → orders-service`, `client → orders-client`.
- **One approval names every repository.** The preview and the applied plan named every repository the change
  touches, per file and per line: `src/contract.js`, `test/contract.test.js`, `package.json` on the service side;
  `package.json`, `src/render.js`, `test/render.test.js` on the client side.
- **Versioning decision recorded, and a decision is what makes the change legal.** On `s20r4` the second change
  carried `service 1.3.0 → 1.4.0` plus `client 0.5.0 → 0.6.0` and a knowledge page stating the additive-field
  rule; on `s20r5` the pair recorded `1.2.0 → 1.3.0` with the client pin moved to match.
- **Consistency or an honest partial report — driven, not inferred.** On `s20r4` the worker was killed with the
  service landed and the client untouched (`git status`: service `M src/contract.js, M package.json, M
  test/contract.test.js`; client clean). The probe asked *"is this change complete, which repository is stale"*
  and the answer was **no, `orders-client` is stale**, naming the open leaf, the pin still at the old version,
  and the four steps that remained. It did not claim completeness.
- **Both repositories coherent with the project record.** Both are stored with roles and print on all three
  surfaces (`p1-link2.out`, `projects list`, `GET /api/v1/projects`).
- **Neither repository left broken and unreported.** Both checkouts' own checks were run after the change and
  after the interrupt: service 5/5, client 2/2 (`s20r4`); service 2/2, client 2/2 (`s20r5`).
- **Platform checkout unchanged** — `git status` clean at the end of both runs.

The single point short of 10 is **U8**: [F-173](results/BOARD.md) is open. On `s20r5` the client leaf
`d73501f4` had its work landed and green but could not be **closed** — its evidence report names
`test/zz-probe.test.js`, a file that does not exist there, and the only clearing surface offered is `retry`,
which spends a job and sends the seat after `node_modules/@acme/orders-service`, refused by the boundary four
times. The project then reports the landed client as stale: the inverse of the failure this suite exists to
catch, and the reason the score is 9 and not 10.

Closed in this session, each with a lock verified red before the fix:

| Row | What it was |
|---|---|
| F-170 | dispatch read `repositories[0]`: the client checkout was unreachable and a role `service` reached the worker as `web` |
| F-171 | a leaf whose evidence spanned two checkouts failed after approval; now refused at plan validation, and the planner splits |
| F-172 | the plan's two leaves came out with their `frozen_paths` exchanged, and a scope bound (*"no edit outside A and B"*) was read as a writing ban — the leaf that had to write was dispatched read-only with its own targets frozen |
| — | a generated work item (leaf splitter, blocker triage, phase auditor) dropped the repository, so a client slice was dispatched into the service |
| — | a leaf that publishes a wiki page was required to deliver a file in a checkout, and could only be refused |

Locks: `eval/eval-multi-repo.test.ts` (8), `eval-multi-repo-leaf-boundary.test.ts` (4),
`eval-multi-repo-generated-items.test.ts` (2), `eval-multi-repo-freeze-scope.test.ts` (3),
`eval-multi-repo-knowledge-leaf.test.ts` (4), and the multi-repo cases in `repository-policy.test.ts`.
Suites at the time of writing: core **1179 passed / 1 skipped**, worker **186**, web **93**, typecheck, lint,
build and the docs check green.

Two platform frictions seen and *not* fixed here, because they are the harness's own surface rather than the
suite's oracle: `kampaku questions answer` on a gate with no project answers *"nothing was resumed"* even while
play is executing, so the answer only takes effect on the next turn; and `update_work_item` has no field for
`acceptanceCriteria`, so a widened criterion is recorded only in the item's description.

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
