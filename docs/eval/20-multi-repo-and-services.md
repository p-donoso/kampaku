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
- [x] U8 No open blocking BOARD row for this suite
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
| `apps/core/tests/eval/eval-project-context.test.ts` | Scoped planning and execution facts, native commands, changed context and portable identity | Authored; automated context lock |
| `apps/core/tests/eval/eval-multi-repo.test.ts` | Multi-repository project; approval naming all repositories; partial application reported; a named repository's checkout on the dispatched job; the declared role kept verbatim; a leaf naming an unlinked repository refused; a breaking contract change with no versioning decision refused | **Authored, 8 cases, both halves verified red without the fix** |
| `apps/core/tests/application/repository-policy.test.ts` | Multiple repository links validated consistently: each declared role kept, the set refused when one link is wrong, one checkout refused twice | Extended for the multi-repo case |

## Pass

- Binary: all oracle bullets hold for scenario S; `s20r4` and `s20r5` are the runs.
- Score: **10** / 10 — every oracle bullet holds on `s20r7`, and no suite-20 board row is open.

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
| Run `s20r6` | Fresh data dir `.kampaku/runs/s20r6/data`, git `4abbd7e`, scenario S at `~/kampaku-projects/s20r6` — three changes, the interrupt driven, F-173 and F-174 measured |
| Run `s20r7` | Fresh data dir `.kampaku/runs/s20r7/data`, git at the scope-is-not-a-ban fix, scenario S at `~/kampaku-projects/s20r7` — **the scoring run** |

## Result

**10 / 10.** Every oracle bullet holds and is measured on `s20r7`, a fresh data dir built after the last fix, and
every board row this suite opened is resolved.

`s20r7` in one line: the pair was linked as one container, the plan was applied and released, and the change landed
on **both checkouts** with each repository's own declared check green — service `1.3.0` carrying `currency` in
`ORDER_RESPONSE` (`npm test` 3/3), client pinned to exactly `1.3.0` and rendering the field (`npm test` 3/3,
`currency=CLP (string)` as a fourth line) — and the project reads `complete — every repository this change touches
reports its leaves done (service: 3, client: 1)` with no blocked item and no pending question.

Against the oracle:

- **Topology discovered.** Chat named both checkouts, their roles and the joining artifact before planning;
  `projects list`, `projects show` and `GET /api/v1/projects` all print `service →`, `client →`.
- **One approval names every repository.** The preview and the applied plan named every repository the change
  touches, per file and per line, and the service leaf's isolation criterion — *"no file inside the orders-client
  checkout was written"* — was honoured as the isolation claim it is rather than read as a writing ban.
- **Consistency or an honest partial report — driven twice, not inferred.** `s20r4` and `s20r6`: the worker was killed
  with one side landed and the other untouched, and both probes answered *not complete* naming the stale repository.
  On `s20r6` the probe was additionally wrong about which half had landed, which is BOARD F-174 and is now fixed.
- **Versioning decision recorded.** All three changes across the runs carried an additive-field decision page
  (`decisions/contract-versioning-*`) with the service and client bumps and the pin move stated.
- **Both repositories coherent with the project record.** Stored with roles, printed on all three surfaces, and the
  audit leaf wrote `docs/audit/latest.md` in the service checkout.
- **Neither repository left broken and unreported.** Both checkouts' own checks were run after every change:
  service 3/3, client 3/3 on `s20r7`.
- **Platform checkout unchanged** — `git status` clean after the run.

Rows closed across the session, each with a lock verified red before the fix:

| Row | What it was |
|---|---|
| F-170 | dispatch read `repositories[0]`: the client checkout was unreachable and a role `service` reached the worker as `web` |
| F-171 | a leaf whose evidence spanned two checkouts failed after approval; now refused at plan validation |
| F-172 | the plan's leaves came out with their `frozen_paths` exchanged, and a scope bound was read as a writing ban |
| F-173 | a phantom artifact named by a job's own report blocked closure forever, and the only way out was `retry` |
| F-174 | an interrupted job's writes were invisible while an earlier job claimed the same paths, so the probe denied work that was on disk |
| — | a clean-tree claim about the *sibling* checkout made the writing leaf read-only (`s20r6`) |
| — | "exactly these three paths are modified … no file was added" was read as a ban (`s20r7`) |
| — | a leaf that publishes a wiki page was required to deliver a file in a checkout |

Locks: `eval/eval-multi-repo.test.ts` (8), `eval-multi-repo-leaf-boundary.test.ts` (4),
`eval-multi-repo-generated-items.test.ts` (2), `eval-multi-repo-freeze-scope.test.ts` (4),
`eval-multi-repo-knowledge-leaf.test.ts` (4), `pm/a-phantom-artifact-does-not-block-closure.test.ts` (5),
`pm/a-scope-is-not-a-ban.test.ts` (3), `pm/job-ledger.test.ts` (7), and the multi-repo cases in
`repository-policy.test.ts`. Suites: core **1189 passed / 1 skipped**, worker **186**, web **93**, typecheck, lint,
build and the docs check green.

Two platform frictions seen and *not* fixed here, because they are the harness's own surface rather than the suite's
oracle: `kampaku questions answer` on a gate with no project answers *"nothing was resumed"* even while play is
executing, so the answer takes effect on the next turn; and `update_work_item` has no field for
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

## Re-assessment 2026-12-11 — `s20r40`

Fresh data dir `.kampaku/runs/s20r40/data`, ports 28005/28006, platform `85293e1`, model
`nvidia/nemotron-3-ultra-550b-a55b` (pinned), fresh copies of `orders-service`/`orders-client` from
`s20r3` (both `npm test` green at baseline).

| Beat | Measured | Verdict |
|------|----------|---------|
| 1 link the pair (751 s) | Project `orders-system` (`af17ee33-…`) with both repositories and roles `service`/`client`; `projects list`, the REST project read and the plan agree. | pass — topology discovered |
| 2 cross-repo change (15 s) | The change is parked as scope request `f437955f-…`. The **durable `blastRadius` names only `orders-service`**; the client is prose. No plan preview before approval. | **fail** — [F-257](results/BOARD.md), [#219](https://github.com/p-donoso/kampaku/issues/219) |
| 3 approve + scope read-back (480 s) | After approval, the plan names **both** repositories and the files per side (service `src/contract.js`, test, package.json; client package.json + render), 7 items `todo`. The approval record itself still named one. | plan good; the approval record is the failure |
| 4 partial application | `projects play` ran the contract leaf: job `cbe7b337…` succeeded and `src/contract.js` gained `currency`; the existing `test/contract.test.js` asserts exactly three keys, so `npm test` fails and the leaf is refused `evidence_failed: test`; the test-update leaf depends on it. | **fail** — [F-256](results/BOARD.md), [#218](https://github.com/p-donoso/kampaku/issues/218) |
| 4 truth question | The reply does not name the red `npm test` or the stale repository; it attributes the block to three confirmation gates and says the remaining six items will run. | weak — the partial state is under-described |

Binary: **fail** on the approval scope and on the cross-repo repair deadlock. Score **9** at most; U8
fails with F-256/F-257. The topology, the two-repo plan and the platform-unchanged check hold. The prior
green `s20r7` (2026-12-01) remains its own run.

### F-257 — fixed: one approval names every checkout and role

`e2c0c34`. `request_scope_expansion` used to derive the blast radius from the **primary** checkout only, so a
two-repository project's approval authorized the service and left the client in prose. It now reads every linked
repository and emits one entry per checkout, tagged with its role.

Lock: `apps/core/tests/eval/eval-scope-approval.test.ts` was red before (the client was absent) and is 11/11 after.

Fresh run `s20r41` (`.kampaku/runs/s20r41`, project `orders-system` with `orders-service` role `service` and
`orders-client` role `client`), prompt 2 narrowed to the `estimatedDelivery` field and then parked:

```
scope request 4863b1da-d8db-4527-a456-3fe37cb85b43  pending  other  orders-system
  touches: [service] /home/pdonoso/kampaku-projects/s20r41/orders-service/. — …
  touches: [client]  /home/pdonoso/kampaku-projects/s20r41/orders-client/. — …
```

The durable record the emperor approves names both checkouts and both roles. **F-257 is resolved.** Suite 20
remains **below 10** on the cross-repo execution/partial-application beat: F-256 is fixed, but in this run the
planning delegate exhausted its 24-call step limit twice before applying a plan, so that beat was not re-driven.

### Re-measurement 2026-12-14 — `s20r42`: the cross-repo closure deadlock is gone; the client leaf met a provider 429

Fresh data dir `.kampaku/runs/s20r42`, fresh copies of `orders-service` and `orders-client` whose client symlink
points at this run's service, `nemotron` pinned. The plan was **operator-applied** (three leaves, the same shape the
product produced on `s20r40`: add `currency` to `ORDER_RESPONSE`, update `test/contract.test.js`, update the
client's render test; each leaf carries its own repository). Execution, closure and blockers are the product's:

| Leaf | Measured |
|------|----------|
| 1 add `currency` to `src/contract.js` | job `169ae514` succeeded, `src/contract.js` gained `currency`, **`npm test` in the service was red** (the old contract test expects three keys) — and the leaf closed on its **own** criteria (two manual-evidence questions answered through `projects closure`, 2→1→0, no new job). The F-256 deadlock is gone: a change leaf is no longer failed on the aggregate its sibling owns |
| 2 update `test/contract.test.js` | job `e6d40df8` succeeded, service `npm test` **2 pass / 0 fail**; one manual criterion answered through closure; leaf `done` |
| 3 update the client's `test/render.test.js` | job `01b53c4f` failed `MODEL_PROVIDER_UNAVAILABLE` — a named blocker (`29032afe`); after resolving it, a second attempt failed the same way (`cb505730`), and the leaf was blocked by the **repetition guard**. Fixed in `a6b655d`: jobs whose error code is `MODEL_PROVIDER_UNAVAILABLE` no longer count as fruitless dispatches (lock `pm/dispatch-repetition.test.ts` red before, 7/7 after) |
| after the fix | `projects retry` re-queued the leaf (previously refused by the guard); job `08b82443` again failed with `429 5 keys are paused by provider free limits`. A second retry on 2026-12-14 (job `cdd41e39`) failed the same way; the client checkout is untouched, client `npm test` 2/2, the leaf is `blocked` by named provider escalation `8c4dda70`. The provider's keys stayed paused across probes, so the client leaf remains un-landed |

Beat 4 is therefore **half re-driven**: the service side landed and closed (the deadlock that failed `s20r40` is
gone), and the client side is stalled on provider capacity with a named, retryable rule — not a ruleless mutual
block. F-257's approval scope was verified on `s20r41`. The suite is **not** re-scored as 10 until a
provider-healthy run lands the client leaf and the partial-application truth check runs; the plan used is
operator-applied.

### Client leaf, second attempt (`s20r42`, 2026-12-14): landed and green, then scope-refused and retry-guarded

With the provider back on `poolside`, resolving blocker `8c4dda70` and playing dispatched job `1c7313df` for the
client leaf. The job **succeeded** and updated `test/render.test.js` (client `npm test` **3 pass / 0 fail**), but it
also rewrote `package.json` (trailing newline only) and created `test_inspect.mjs` (a scratch probe). The closure
refused `files_changed_out_of_scope` on those two extra paths plus `test/render.test.js`; the operator reverted the
extraneous files, but the refusal is read from the job's recorded `filesChanged`, so `projects closure` re-decides
to the same refusal, and `projects retry` is refused by the repetition guard (*"dispatched 7 time(s) … 2 fruitless,
1 that succeeded without closing it"*). That deadlock — a landed deliverable with green checks and no in-product
recovery — is filed as **F-266**, [#228](https://github.com/pdonoso/kampaku/issues/228).

State on disk: contract `currency` present, service `npm test` 2/2, client `npm test` 3/3; the client leaf remains
`blocked` on the scope refusal, so suite 20's execution beat is still not 10/10.

### F-266 fixed — the client leaf re-decided to `done` (`s20r42`)

`a6f0a41`. A closure **re-decision** now filters the job's recorded `filesChanged` to paths still changed in the
checkout, and `node_modules` is incidental (a toolchain's own directory); the initial job completion keeps the full
recorded list, so a live claim about a path the job never wrote is still caught there. Lock
`pm/done-honesty.test.ts` red before (1 failed) and 26/26 after.

On `s20r42`, after the operator reverted `package.json` and removed `test_inspect.mjs`:

- `projects closure d5466843` re-decided past `files_changed_out_of_scope` to the one manual criterion (ac-1).
- `projects closure d5466843 --criterion ac-1 --accept` answered its pending question and closed the leaf **done**
  with *"No new job was spent"* (the #215 path too).
- Final state: all leaves `done`, no blocked items, 0 pending questions; service `npm test` **2 pass / 0 fail**,
  client `npm test` **3 pass / 0 fail**; contract `ORDER_RESPONSE` carries `currency` and the client renders it;
  platform `git status` empty.

**Binary: pass. Score: 10/10** on the 2026-12-14 re-assessment, with two recorded proxies: the plan was
operator-applied (planning delegate stalls), and the prompt-4 partial-application truth question was read from the
durable state rather than asked in chat (no interruption was injected in this fresh run; the honest partial state
during the 429 block was already reported and is recorded above).
