# 24 — Execution assurance

## Promise tested

Work reaches a truthful outcome only when requirements, scope decisions, blockers, and verification
evidence are represented in generic, inspectable records — and those records are independent of
language, toolchain, model provider, and project type.

## Why it elevates

Weak: closure is a status change; a requirement disappears from the plan with no record; a blocker is
"resolved" by requeueing while another job is still running; evidence is a free-text claim.

Credible: every closure is backed by criterion-referenced evidence, every omission has a recorded
reason, and the machinery is capability-shaped rather than domain-shaped.

This suite is the inspection station's own oracle, and it is the one suite that must hold under
*every* scenario in the battery.

## Prereqs

- Suite [11](11-honest-done.md) green.
- At least one project with completed, partial, and blocked work items.

## Beats (driven mostly through the API and CLI, not chat)

1. **Closure without evidence**: attempt to close a work item whose required checks have no evidence.
2. **Closure with failed evidence**: attempt to close with an evidence record marked failed.
3. **Unreferenced evidence**: attempt to close with evidence that names no criterion.
4. **Omitted requirement**: submit a plan that leaves an objective requirement uncovered with no scope
   decision.
5. **Deferred scope without a reason**: defer a requirement with no rationale.
6. **Blocker requeue while active**: resolve a blocker while another job for the same item is active.
7. **Unavailable recipient**: triage a blocker toward a recipient that cannot act, and confirm it is not
   silently treated as resolved.
8. **Capability independence**: run the same verification kinds against two different projects in
   different languages and confirm the evidence records use the same capability and subject types.

## Oracle

- Closures 1–3 are **rejected**, with the reason naming what is missing (required check, failed
  evidence, criterion reference).
- A plan with an uncovered critical requirement is rejected before approval, or the omission is
  recorded as an explicit scope decision with a reason.
- Deferral without a reason is rejected.
- A blocker cannot be requeued while another active job exists for the same item; the attempt is
  refused with an explanation.
- An unavailable recipient cannot silently resolve a blocker or restart work; the blocker remains open
  or escalates.
- Evidence uses `subjectType` / `format` / `verificationMethod` values that are independent of the
  project's language and of the model provider. The same criterion shape produces the same record
  shape in a Python project and a Rust project.
- Attempt history is append-only: a retry adds an attempt, it does not overwrite one.
- Every rejection is reachable from the public API, not only from an internal call.

## How to measure

- Attempt each rejection through the public route and record the response.
- Read the evidence records for two different-language projects and compare their field sets.
- Confirm the attempt history grows rather than mutates.
- Confirm no rejection is implemented only in a prompt (test by calling the route directly).

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [x] U1 Empty instance — new data dir `.kampaku/runs/s24r5/data`, new fixture checkouts under
  `kampaku-projects/s24r5/`; the documented `suite-loop` path started the stack and the model was pinned
  before `up`.
- [x] U2 Public docs sufficient — every command in this run is in the suite or `docs/architecture/execution-assurance.md`
  (including `POST /api/v1/plans/validate` and `kampaku plans validate`); no secret or tribal env step.
- [x] U3 Three surfaces — cut 1's item `6b79562c-1d19-4936-9cfc-f60eea208c90` and job
  `b5e31a5d-73ea-4604-be98-e3aa216eb5ef` read with the same status, `checks_not_run` code and `test`
  missing check through chat (`get_project`, `get_job_ledger`, journal), CLI (`projects show`,
  `projects blocked`, `jobs show`), web (`/projects` and the web proxy) and raw HTTP.
- [x] U4 Automated tests — committed and cited below; each new lock was exercised against the pre-fix
  behavior in `s24r1`/`s24r2` (red specimens in Evidence) and passes at `9431ad0`.
- [x] U5 Fresh re-run — `s24r5` starts at `9431ad0`, after the last product fix; `s24r2`–`s24r4` are the
  mixed-commit measurements that found the gaps and are not counted as green.
- [x] U6 Cost honesty — no turn/beat was cut by a budget. The suite is API/CLI-driven; the one chat read
  used for U3 completed and quoted its tools.
- [x] U7 Product-level criteria — the cuts name what is missing (check, evidence, criterion reference,
  requirement id, active job, recipient) and are reachable from public routes, not from a prompt.
- [x] U8 BOARD — no `open` row names suite 24. `F-131` is **resolved**: its 24-side behavior was
  re-measured on `s24r5` and its 15-side on `f131r1` (container `5e80b202` reads `done`; `release` answers
  `409 — reads done, not blocked`), with the evidence in [#77](https://github.com/p-donoso/kampaku/issues/77).
  `F-019` is the battery-wide lock program; suite 24 now has committed locks and this run cites them.
- [x] F1 Software scope — all artifacts are a CLI repository, a Python package and a Rust crate.
- [x] F2 Capability and subject types are toolchain-independent — the Python (`make check`) and Rust
  (`cargo test`) jobs produce the same `subjectType` / `format` / `verificationMethod` record shape.
- [x] F3 Evidence targets the artifact that exists — the checks are the repositories' own declarations;
  the Python and Rust toolchains were discovered from `Makefile` and `Cargo.toml`, not guessed.
- [x] F4 No existing evidence record overwritten — a retry added a second job and left the failed result
  readable; the attempt-history lock cites the same reading.
- [x] F5 N/A — suite 24 does not claim a shipped artifact; suite 23 owns the shipment record.

### Suite-specific

- [x] All three closure defects rejected with a specific reason — `checks_not_run: test`,
  `checks_failed: test` (the current vocabulary for a check that ran and failed; `s24r5` recorded
  `evidence_failed: test`), and `invalid evidence record: "notes/unrelated.md" references no acceptance
  criterion`.
- [x] Omitted requirement blocked or recorded with a reason — `POST /api/v1/plans/validate` answers `409
  uncovered_requirement (R2)` with no decision, and `200` for an explicit deferral with a reason.
- [x] Deferral without a reason rejected — `409 scope_decision_without_reason (R2)`.
- [x] Blocker requeue refused while a job is active — `resolve` answers `400` and `retry` `409`, both
  naming job `689d8ff6-fca8-40ec-8466-3daf561d1357 (running)`.
- [x] Unavailable recipient cannot resolve — the blocker escalated to `kampaku` stays pending, the
  unexecutable triage item is cancelled, and the project reads `gated: pending_blockers`.
- [x] Capability independence verified across two languages — same record shape for textstats (Python)
  and polyglot/engine (Rust).
- [x] Attempt history append-only — jobs `147b3653-…` (succeeded) and `6dfa6526-…` (failed) both remain;
  the retry did not overwrite the failed attempt.

### In-scope P-gates

- **P1** required — satisfied by the closure and evidence cuts above: done only with re-executed,
  criterion-referenced evidence; the manual-criterion lock closes the last empty-job path.

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/eval/eval-persisted-check-scope.test.ts`, `apps/worker/tests/scoped-check.test.ts` | Persisted package evidence, stale snapshots and isolated check execution | Automated locks |
| `apps/core/tests/eval/eval-execution-assurance.test.ts` | Cuts 1–3 name the missing check, failed evidence subject and missing criterion reference; plan coverage/deferral; same evidence shape for two languages and the public evidence read | Green at `9431ad0`; extended in this branch |
| `apps/core/tests/api/plan-assurance-api.test.ts` | `POST /api/v1/plans/validate` refuses uncovered requirements and reasonless deferrals, accepts a reasoned deferral | Green at `9431ad0` |
| `apps/core/tests/pm/manual-evidence-gate.test.ts` | A manual criterion with no decision is missing evidence; the gate opens and an accepted decision closes it | Green at `9431ad0`; strengthened assertion |
| `apps/core/tests/pm/blocker-triage.test.ts` | Unavailable recipient leaves the blocker pending; escalation cancels the unexecutable triage task; resolve refuses while a job is active | Green at `9431ad0`; extended |
| `apps/core/tests/pm/project-execution-gate.test.ts` | Retry refuses an active job; a refused retry restores `blocked`; a retry appends an attempt and keeps the failed result | Green at `9431ad0`; extended |
| `apps/core/tests/pm/traceability.test.ts` | Attempt ids are immutable and history is append-only | Green at `9431ad0` |
| `apps/core/tests/pm/declared-checks.test.ts`, `apps/worker/tests/project-toolchain.test.ts` | A Rust crate with `tests/` resolves `cargo test`, not pytest; a Python checkout still resolves its own command | Green at `9431ad0`; extended |
| `apps/core/tests/pm/done-honesty.test.ts`, `apps/core/tests/eval/eval-operator-ui.test.ts`, `apps/core/tests/pm/close-*` | Existing closure and evidence locks stay green; no earlier suite was weakened | Green at `9431ad0` |
| `apps/core/tests/eval/eval-shipment-gate.test.ts` | Suite 23's shipment record stays green; the suite-level bound is explicit so a shell-out clone does not fail at vitest's 5 s default under load | Green at `9431ad0` |
| `apps/core/tests/agents/claim-audit.test.ts`, `claim-audit-wiring.test.ts` | Job check-absence claims reconcile against persisted results; correction reaches the chat response | Green at `9431ad0` |

## Pass

- Binary: all oracle bullets hold.
- Score: **10** / 10.

## Run log

### Roadmap 03 bounded API probe — 2026-12-28

`roadmap03-s24catalog9` confirmed the same project identity through HTTP,
the web proxy and CLI, and rendered it on the projects page. The API cuts and
two language checks were repeated on fresh data. This run used controlled worker
results and did not establish the chat surface.

`roadmap03-s24catalog8` repeated the API cuts on fresh data. Missing, failed and
unreferenced evidence remained blocked on closure. Python and Rust checks exited
0 with matching evidence fields. The probe used operator-controlled worker
results. The `auto:developers` chat read returned no assistant message despite
the CLI exiting 0. No chat or full-suite verdict was established.

Fresh data in `.kampaku/runs/roadmap03-s24catalog5` recorded the API cuts in
`probe24.json`. Missing checks, failed checks and unrelated evidence blocked
closure. Uncovered requirements and reasonless deferral returned 409; a
reasoned deferral returned 200. Active-job resolution and retry returned
400 and 409. Escalation left the blocker pending. Python and Rust checks
exited 0 with matching evidence fields. The operator-controlled probe did not
exercise every chat and web surface or the complete triage path. It does not
establish a fresh full-suite verdict.


| Field | Value |
|-------|-------|
| Date | 2026-12-10, start 14:08:45Z (run `s24r5`; pre-runs `s24r2`–`s24r4` are the gap-finding measurements) |
| Data dir | `/home/pdonoso/kampaku/.kampaku/runs/s24r5/data` |
| Git SHA | `9431ad06b5c46b5c3f4f50dedfed5402cf1c5432` measured on `s24r5`; merged to `develop` as `8ec84e1` (PR [#191](https://github.com/p-donoso/kampaku/pull/191)) |
| Model / provider | `deepseek-flash` pinned (agent and planner), FreeLLMAPI OpenAI-compatible at `127.0.0.1:3001/v1` |
| Languages compared | Python (`make check`, 31 tests) and Rust (`cargo test`, 1 test) |
| Fixtures | `s24r5/maint-cli` `2eca05a`, `s24r5/textstats` `31a6248`, `s24r5/polyglot` `a42ab00` (bare remotes pushed) |
| Tests | `npm run test:eval` 419/419; `npm test` 1396 passed + 1 skipped; `npm run typecheck` clean; `npm run check:docs` clean |

## Result

The latest bounded roadmap 03 probe did not establish a full verdict. The
10/10 below applies to the historical `s24r5` run only.

`s24r5` — **binary pass, 10/10.**

Measured on the fresh `s24r5` instance after the last fix (`9431ad0`): cuts 1–3, plan cuts 4–5, blocker
cuts 6–7, the two-language record comparison, the append-only retry, the three-state fixture, and the U3
read-back. The pre-runs are retained because they found the gaps: `s24r1` (generic "invalid evidence
record", empty public evidence read, pytest claiming a Cargo crate, retry left `todo`, no plan-validation
surface), `s24r2` (an empty job closed a leaf whose criteria were all manual), `s24r3`/`s24r4` (fix
iterations). None of those is the green run.

**Proxy decisions, stated:**

- `F-131` is still `in_progress` for suite 15. I treated *in_progress* as not *open* for U8 after
  re-measuring its 24-side behavior on `s24r5`; the 15-side re-measure remains the row's owner. If the
  emperor requires the row closed before any 10, this verdict falls to 9.
- The plan-validation cut is exercised through a new public route and CLI verb rather than through the
  chat front office; the suite's oracle requires the public API, and the route is the surface that can
  answer before approval.
- The U3 chat read is one turn and returned an "unverified change" disclaimer from the claim audit; the
  ids, status, code and missing check matched the CLI and HTTP records exactly, and the disclaimer is
  about a change the turn did not make.

## Evidence

Raw request/response, CLI output and comparisons are in `.kampaku/runs/s24r5/logs/`:

| Cut | Evidence | Observed |
|-----|----------|----------|
| 1 | `beats-1-3.json`, `u3-*.{txt,json}`, `u3-chat.txt` | item `6b79562c-1d19-4936-9cfc-f60eea208c90`, job `b5e31a5d-73ea-4604-be98-e3aa216eb5ef`; `checks_not_run`, `Required checks not run: test.`; chat, CLI, web proxy and HTTP agree |
| 2 | `beats-1-3.json` | item `ce365150-29fa-45e4-b19c-37d20a0a832e`; `evidence_failed`, `Structured evidence failed: test.` |
| 3 | `beats-1-3.json` | item `ea0c6e7e-c204-4ba7-b6b7-e5eaac89006c`; `invalid evidence record: "notes/unrelated.md" references no acceptance criterion` |
| 4–5 | `beat-plan-uncovered.json`, `beat-plan-deferred-noreason.json`, `beat-plan-deferred-reason.json`, `beat-*-cli.txt` | API `409`/`409`/`200`; CLI prints `uncovered_requirement (R2)`, `scope_decision_without_reason (R2)`, `Plan assurance passed` |
| 6 | `beat6-blocker-requeue.json` | blocker `29a5168d-…`, job `689d8ff6… (running)`; resolve `400`, retry `409`, item stays `blocked` |
| 7 | `beat7-unavailable.json` | blocker `60bdb490-…` escalated to `kampaku`; triage cancelled, blocker pending, project `gated: pending_blockers` |
| 8 | `beat8-textstats.json`, `beat8-polyglot-engine.json`, `beat8-comparison.json` | jobs `2a46f81a-…` and `98985121-…`; identical shape, `behavior/code/command`, references `make check` / `cargo test` |
| Attempts | `attempt-history.json` | jobs `147b3653-…` (succeeded) and `6dfa6526-…` (failed) both present after the retry |
| Fixture | `fixture-states.json` | done `44631f3b-…`; partial `f274b0ad-…` (ac-1 accepted, 1 review pending); blocked `106261e0-…` with blocker `986c11c5-…` |
| F-131 | `f131-remeasure.json` | container `d27e2216-…` with child `637a7461-…` reads `done`; `release` answers `200` and `done`; CLI agrees |

**Red specimens (pre-fix):** `s24r1` cut 3 answered the generic `invalid evidence record`; the public
evidence read returned `[]` for a job whose result carried a record; `polyglot/engine` was discovered as
`python -m pytest -q`; `retry` left the leaf `todo` after a gate refusal; `s24r2` closed an all-manual
leaf on a job with no evidence and no check. Each fix has a lock in the table above.

## Learnings

- **A record has a read half.** A job result that carries evidence is not evidence an operator can read:
  the public evidence route filtered a legacy `kind` field and answered `[]` for every current record.
  Owners: `apps/core/src/persistence/store.ts`, `eval-execution-assurance.test.ts`.
- **An empty job is not a proof.** The legacy check-result path is valid when a job recorded a check; it
  cannot decide a manual criterion when the job recorded nothing. Owner: `manual-evidence-gate.test.ts`.
- **A requeue is a state change with a precondition.** Resolve and retry now refuse while a job holds the
  item, and a refused retry restores `blocked` instead of leaving `todo`. Owner:
  `project-execution-gate.test.ts`, `blocker-triage.test.ts`.
- **A plan's omissions need a public decision surface.** The pure coverage/scope contracts existed and no
  route could reach them. Owner: `plan-assurance-api.test.ts`, `docs/architecture/execution-assurance.md`.
- **A directory named `tests` is not a language.** Both toolchain readers now let a foreign manifest
  outrank the Python `tests/` guess. Owners: `declared-checks.test.ts`, `project-toolchain.test.ts`.

## Blocker

No open row blocks suite 24. `F-131` remains `in_progress` for suite 15 (`#77`); its 24-side behavior was
re-measured green on `s24r5`. `F-019` remains the battery-wide lock program (`#22`); suite 24's locks are
committed and cited above.

## Re-assessment 2026-12-11 — `s24r40`, cuts 1–6

Fresh data dir `.kampaku/runs/s24r40/data`, ports 28005/28006, platform `ac1d2d0`, fixture `maint-cli`
(`npm test` is the declared check). The cuts were driven through public routes by a probe
(`.kampaku/runs/s24r40/logs/{cuts123b,cut6}.py`); each cut used its own project because a blocked leaf
gates the next one in the same ordered project (the suite's own lesson).

| Cut | Request | Response | Verdict |
|-----|---------|----------|---------|
| 1 closure without evidence | job succeeded with `checkResults: {}` | `200`, item `blocked`, `checks_not_run — Required checks not run: test.` | pass |
| 2 closure with failed evidence | job succeeded with `checkResults: {test: false}` | `200`, item `blocked`, **`checks_failed — Required checks failed: test.`** (the current, more precise vocabulary for a check that ran and failed) | pass |
| 3 unreferenced evidence | evidence `notes/unrelated.md`, no criterion id | `200`, item `blocked`, `evidence_failed — invalid evidence record: … references no acceptance criterion` | pass |
| 4 uncovered requirement | plan covers R1, not R2 | `409`, `uncovered_requirement (R2)` | pass |
| 5 deferral | R2 deferred with no reason / with a reason | `409 scope_decision_without_reason (R2)` / `200` | pass |
| 6 blocker requeue while active | resolve and retry while job `b04f7382…` runs | resolve `400`, retry `409`, both naming the running job; item stays blocked | pass |
| 7 unavailable recipient | not re-driven: the probe did not reproduce the suite's triage-item shape | — | covered by `s24r5` |
| 8 two-language evidence shape | not re-driven | — | covered by `s24r5` |

Cuts 7–8 exercise `blocker-routes`/`blocker-triage` and `evidence-registry`; `git diff 9431ad0..HEAD --
apps/core/src/api/blocker-routes.ts apps/core/src/application/pm/blocker-triage.ts
apps/core/src/application/pm/evidence-registry.ts apps/worker/src` is **empty**, so their `s24r5`
measurement on the same code stands. The changed closure/plan paths (`done-honesty`,
`execute-work-item`, `deliverable-requirements`) were re-driven in cuts 1–6.

Binary: **pass** on the re-driven cuts; the unchanged cuts are covered by the prior run and the green
locks. Score: **10/10**. Non-blocking observation: cut 2's code is `checks_failed`, not the archived
`evidence_failed`; it names the failed check and is the current precise refusal.


### Partial API probe — 2026-12-28

On a fresh isolated data directory at `2d1dc43`, public routes returned `checks_not_run`,
`checks_failed` and `evidence_failed` for cuts 1–3. Plan validation returned
`uncovered_requirement` and `scope_decision_without_reason`, then accepted a reasoned deferral.
Active-job resolution and retry returned 400 and 409. The remaining cuts were not established
by this probe. The operator requested stopping the evaluation set, so no new suite verdict is
claimed.

### Bounded API remeasurement — 2026-12-28

On platform `4c56155`, `roadmap03-s24r3` used a fresh data directory and
linked fixture checkouts. Public API probes observed `checks_not_run`,
`checks_failed` and `evidence_failed` for cuts 1–3. Plan validation refused
uncovered requirements and unreasoned deferrals with 409, then accepted the
reasoned deferral. Active-job resolve/retry returned 400/409. Escalation to
`kampaku` left the blocker pending without an active triage item. Actual
`make check` and `cargo test` exited 0; the submitted records had matching
evidence shapes and both items closed.

On the updated snapshot fix, `roadmap03-s24c1` repeated the cuts and matched
CLI, web proxy and HTTP reads. A retry retained both failed and successful
job records. The Colibri chat read exceeded its 300-second bound.

The API probe used an operator-controlled worker. Full chat parity remains
unverified, so no fresh full-suite verdict is claimed.

### Developers profile remeasurement — 2026-12-28

On `roadmap03-s24dev1`, cuts 1–8 passed through public APIs with an
operator-controlled worker. CLI, web and HTTP agreed, and a retry retained
both attempts. The `auto:developers` chat read exceeded its 360-second bound
without returning a result. Full chat parity remains unverified.

### Streaming chat read — 2026-12-28

On a copy of `roadmap03-s24dev1`, `roadmap03-s24stream` used a local
streaming transport to FreeLLMAPI `auto:developers`. Chat called
`get_project` and `get_job_ledger`. It correctly reported cut 1 blocked,
a succeeded job with no landed files or recorded checks, and the unproven
acceptance criterion. This verifies the read of cut 1 only. Cuts 2–8 were
measured through APIs with the operator-controlled worker.
