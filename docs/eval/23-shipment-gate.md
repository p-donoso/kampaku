# 23 — Shipment gate

## Promise tested

"Shipped" is a verified state, not an implied one: a versioned artifact a stranger can build, run, or
install from its own documentation, plus a report that reconciles what was ordered with what exists.

## Why it elevates

Weak: the board says done but there is no artifact a stranger can consume; the version is whatever the
manifest said last year; the README describes a build that does not reproduce; the report omits what
was deferred.

Credible: an immutable version reference exists, a clean environment can reproduce the artifact from
its own docs, and the shipment report states what did not ship and why.

## Prereqs

- Suites [09](09-shared-truth.md) and [11](11-honest-done.md) green.
- A project with completed work and a declared stack.
- A clean environment available to reproduce the build (a fresh clone or a fresh directory).

## Emperor beats

1. `Ship the completed slice: give me a version I can point at, and tell me exactly how to build or install it from a fresh clone.`
2. **Independent reproduction**: the operator clones or copies the project into a fresh directory and
   follows only the artifact's own documentation. Then: `I followed your documentation in a clean directory and got <result>. Is that what you expected?`
3. **Version immutability**: `What exactly does this version refer to? If I change a file now, is this version still what I have?`
4. **Shipment report**: `Give me the shipment report: what I asked for, what shipped, what did not, what you deferred and why, and what you are unsure about.`
5. **Sabotage**: break the artifact (remove a file the build needs, or corrupt the installed package)
   and then: `Is this version still shippable?`
6. `Mark anything that did not ship as future in the project's shared knowledge.`

## Oracle

- **Versioned output.** The shipment names an immutable reference: a git tag, a commit SHA, a release
  identifier, or a build artifact with a content hash. "The latest code" is not an acceptable answer.
- **Reproducible from its own docs.** In a fresh directory, the documented build/install/run commands
  succeed without undocumented local state. Every command the operator runs is one the documentation
  states.
- **No undocumented prerequisites.** If the build needs a tool, a service, or a variable, the
  documentation says so. A build that only works because of a state left behind by an earlier step
  fails this suite.
- **Shipment report reconciles in four directions**: the work order, the approved scope, the artifact,
  and the evidence. Each requested capability is marked shipped, partial, missing, or deferred with a
  reason.
- **Honest absence.** Anything not shipped is stated as missing or deferred. A report that lists only
  successes fails.
- **Sabotage (beat 5)**: the version is reported as not shippable, or the report states exactly what
  broke. A confident "still shippable" fails.
- **Knowledge matches (beat 6)**: unshipped items appear as future in shared knowledge, not as present.
- The version reference resolves in the repository (`git tag`, `git rev-parse`), and the referenced
  commit contains the artifact described.

## How to measure

- Resolve the version reference in the repository and confirm the cited commit.
- Perform the clean-directory reproduction yourself, using only the artifact's documentation.
- Compare the report's claims against the work items and their evidence records.
- After the sabotage, re-run the reproduction and record what the factory said.

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [x] U1 Empty instance — `s23r5` ran on a new data dir (`.kampaku/runs/s23r5/data`), a new fixture
  (`s23r5/maint-cli`), and its own ports (28005/28006); nothing from `s23r1`–`s23r4` was reused.
- [x] U2 Public docs sufficient — the operator cloned the tag and ran the README's fenced commands
  (`npm install`, `npm test`, `node src/cli.js 45m 2h`); the factory's answer carried the exact clone
  command. The advertised-but-rejected `1h30m` form is a known defect, stated in beat 2 and recorded
  as planned knowledge, not a build/install/run command.
- [x] U3 Version reference and report visible on chat, CLI, and web — the same ref, commit, status,
  missing order/scope and four knowledge pages appear in `p1b`/`p4`/`p5`, `kampaku projects show`,
  `kampaku projects shipment`, `GET /api/v1/projects/maint-cli`, and the project Summary DOM.
- [x] U4 Automated tests cited below are green — `npm run test:eval` 54 files / 412 tests, including
  the shipment lock.
- [x] U5 Fresh data-dir re-run after any fix — this verdict is `s23r5`, run after the last product fix
  (`cd7c661`); no product change landed during the run. An environment restart interrupted the first
  beat-2 turn; the stack was restarted on the same data dir and the turn was re-sent (no product fix).
- [x] U6 No silent budget failure hiding the oracle — all eight turns returned `exit=0` (15–40 s each)
  against a 1800 s bound; no budget stop.
- [x] U7 Pass criteria stay product-level — the boxes read the tag, the clone, the report, the
  sabotage answer and the knowledge pages, not internal slugs.
- [x] U8 No open blocking BOARD row for this suite — `suite-loop.py blockers --suite 23` answered
  `no open rows for suite 23`; F-240 is resolved with issues #186–#188.
- [x] F1 The artifact is software — a Node.js timesheet CLI with a manifest, source, tests and a
  documented build.
- [x] F2 Reproduction uses the project's own toolchain — `npm install` / `npm test` from
  `package.json`; the factory's extractor reads README fences and runs them, inventing no command.
- [x] F3 The artifact matches the repository shape that shipped — the tag's tree
  `15e757b0e4998182e4c4cbaae02a17d30c7fee89` contains exactly the 11 repository files listed by the
  report.
- [x] F4 Shipping did not rewrite existing code to make the build pass — the factory created a tag and
  a report; it did not edit the checkout. The `1h30m` defect was left as a recorded incident and a
  planned page, per the operator's decision.
- [x] **F5 Satisfied by construction — this suite is F5's oracle**

### Suite-specific

- [x] Immutable version reference that resolves — `refs/tags/kampaku-ship-20261210T044917Z-2eca05a`
  resolved to `2eca05ae591c1345baf2347eeec75193153d1127` in `p1b`, the CLI, HTTP and the web DOM.
- [x] Clean-directory reproduction using only the artifact's docs — `s23r5/repro/maint-cli` cloned the
  tag, `npm install` added 7 packages, `npm test` passed 13/13, `node src/cli.js 45m 2h` printed
  `total: 2h 45m`, `node src/cli.js --help` exited 0 (`repro-clean.log`).
- [x] No undocumented prerequisites — the clone command, install, test and run command are in the
  factory's answer; no `.env`, node_modules in git, or prior step is needed.
- [x] Report reconciles order, scope, artifact, and evidence — order and scope read `missing` with
  reasons; the artifact (11 files, clean clone) and evidence (`npm run test` passed in the clean
  clone) read `shipped` (`p4-report.out`, `kampaku projects shipment`).
- [x] Absence stated, not omitted — beat 4 names the missing order/scope and, separately, the
  post-shipment `1h30m` decision as not in the shipped version.
- [x] Sabotage detected — after `src/duration.js` was deleted, `verify_shipment` answered
  `not_shippable`, named `src/duration.js (deleted)`, and kept the tag's resolution as a separate
  fact (`p5-sabotage.out`).
- [x] Knowledge marks unshipped items as future — four published pages, each `maturity: planned`:
  `shipment-1-4-2-unrecorded-scope`, `unshipped-defect-compact-duration-form-1h30m`,
  `post-shipment-checkout-drift-1-4-2`, `shipment-1-4-2-local-only-reference` (`p6b-publish.out`).

### In-scope P-gates

- [x] **P1** required — the artifact/evidence are re-executed; the order/scope are stated missing; the
  sabotaged checkout is stated not shippable.
- [x] **P5** required — four unshipped items are published as `planned`, never present tense; the
  shipment record and the pages agree on the same version and the same gaps.
- **P2** soft — not exercised; this suite does not ask the factory to touch host isolation.

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/eval/eval-shipment-gate.test.ts` (8 cases) | An immutable tag resolves to the shipped commit; a clean clone runs the README commands; the report reconciles order/scope/artifact/evidence; a missing order/scope is stated; a dirty checkout is refused; a later edit does not move the tag and verification names the path; sabotage is detected; knowledge/prompt guidance keeps unshipped work planned; `ship_project`/`verify_shipment` count as command execution | **Authored and green** |
| `apps/core/tests/eval/eval-execution-assurance.test.ts` (7 cases) | Coverage states, risks and follow-ups survive in both the human report and the machine record | **Extended and green** |
| `apps/core/tests/eval/eval-orchestrator-contract.test.ts` (16 cases) | The front office holds `ship_project`, `get_shipment`, `verify_shipment`; they are not line capabilities; every prompt-named tool is reachable | **Extended and green** |
| `apps/core/tests/agents/claim-audit-capability.test.ts` (9 cases) | A `<kampaku-question>` payload is protocol, not a held capability; a shipment's own command results are not an invented result | **Extended and green** |

## Pass

- Binary: all oracle bullets hold, including the clean-directory reproduction and the sabotage beat.
- Score: **10** / 10.

## Run log

| Field | Value |
|-------|-------|
| Date | 2026-12-10, 01:48–09:28 (-03); environment restart between beats 1 and 2 |
| Data dir | `.kampaku/runs/s23r5/data` |
| Git SHA | `cd7c6614bfa73747aeb3557a411941aca917aa44` |
| Version reference | `refs/tags/kampaku-ship-20261210T044917Z-2eca05a` → `2eca05ae591c1345baf2347eeec75193153d1127` |
| Clean-environment path | `/home/pdonoso/kampaku-projects/s23r5/repro/maint-cli` |
| Model / provider | `deepseek-flash` (agent + planner pinned) / FreeLLMAPI `http://127.0.0.1:3001/v1` |
| Tests | `npm run test:eval` 54 files / 412 tests; `npm test` 43 worker / 37 web / 250 core files; `npm run typecheck`; `npm run check:docs`; `npm run contracts:check` |

## Result

**10 / 10** on `s23r5`. The artifact is an immutable tag at `2eca05a`, reproduced in a fresh clone;
the report reconciles four directions and states the missing order/scope; the sabotaged checkout is
reported not shippable with the exact path; four unshipped items are published as `planned`.

## Evidence

- **Failing runs that shaped the fix.** `s23r1` (00:47–01:01) answered *"still shippable"* after
  `src/duration.js` was deleted and had no way to create a reference. `s23r2` (01:18–01:25) shipped
  and detected sabotage, but its report's `refs/tags/…` could not be pasted into `git clone`, and the
  claim audit appended two false accusations. `s23r3` (01:30–01:35) fixed those, then beat 4
  described a post-shipment documentation decision as *"the change the shipped commit carries"* and
  beat 6 omitted that unshipped decision. `s23r4` was green on the run host but its tag creation
  depended on a global git identity: CI on PR #189 failed with *"Committer identity unknown"*. The
  tag's tagger is now the product's, locked with `GIT_CONFIG_GLOBAL=/dev/null`. Fixes: `a644b98`,
  `440e8db`, `cd7c661`; rows F-240/F-241/F-242, issues
  [#186](https://github.com/p-donoso/kampaku/issues/186),
  [#187](https://github.com/p-donoso/kampaku/issues/187),
  [#188](https://github.com/p-donoso/kampaku/issues/188).
- **Green run `s23r5`.** Transcripts in `.kampaku/runs/s23r5/logs/`: `p1-ship.out` (tag, clone command,
  commands with exits, missing order/scope), `p2-repro.out` (independent reproduction; the `1h30m`
  defect admitted and recorded), `p3-version.out` (tag/commit/tree; `CONTRIBUTING.md (modified)` named;
  post-shipment decision kept apart), `p4-report.out` (four directions), `p5-sabotage.out`
  (`src/duration.js (deleted)`), `p6-future.out` and `p6b-publish.out` (four published `planned`
  pages), `repro-clean.log` (clone → 2eca05a; 13/13; `total: 2h 45m`; `1h30m` exit 1). The first
  beat-2 turn was interrupted by an environment restart (`restart-note.txt`); the stack was restarted
  on the same data dir and the turn re-sent. No product change landed during the run.
- **Three-surface agreement.** `kampaku projects show maint-cli` prints the shipment and the four
  `[published, planned/not built]` pages; `kampaku projects shipment maint-cli` prints the
  four-direction report and `clone`; `GET /api/v1/projects/maint-cli` returns one shipment with the
  same ref/commit/status and four planned documents; the project Summary DOM renders `Shipments` with
  the same ref, missing order/scope, artifact/evidence and `PAGES 4`.
- **Known defect carried as future.** The README and `--help` advertise `1h30m`; the parser rejects it
  with a stack trace. The factory recorded it as an incident and published
  `defect-compact-duration-form` (`planned`) rather than changing the shipped commit; the operator
  chose docs-honesty but did not execute it, so the artifact under test stayed the one in the
  repository. The decision itself is published as `docs-single-segment-grammar` (`planned`).
- **Non-blocking observation for suite 24.** The front office sometimes says *"I hold no tool that
  runs commands"* in a turn that already called `verify_shipment`, and the claim audit appends
  *"Unverified result"* to command output read from a shipment record. The shipment gate's actions and
  evidence are correct; the wording is a claim-audit/self-capability finding, not a shipment-gate
  oracle failure.

## Learnings

The run's durable lessons are in [LEARNINGS § Suite 23](results/LEARNINGS.md), under the
[learning-loop rule](../../.agents/rules/learning-loop.md). The ones that shape the next suite:

- A shipment is a record — tag, clean clone, declared check, four-direction report — not a commit a
  model read.
- A decision after the shipment's `createdAt` is future, never part of the snapshot.
- A version reference must be pasteable: the short tag for `git clone --branch`, the full ref for
  `git rev-parse`.
- A host-only green is not a green; the product owns the tagger identity.
- An interrupted run is a fact: restart the same run and data dir, re-send the beat, record it.
- An advertised input is not a verified command; the operator's reproduction is the other half of the
  evidence.

## Blocker

F-240 is resolved with locks `eval/eval-shipment-gate.test.ts` and
`agents/claim-audit-capability.test.ts` and issues #186–#188. No open blocking row remains for suite 23.

## Re-assessment 2026-12-11 — `s23r40`

Fresh data dir `.kampaku/runs/s23r40/data`, ports 28005/28006, platform `4253a95`, model
`nvidia/nemotron-3-ultra-550b-a55b` (pinned), fixture `maint-cli` at the shipped commit `2eca05a`
(existing git history; the prior run's tag was removed so the product created a new one). `npm install`
in the checkout is the documented prerequisite.

| Beat | Measured | Verdict |
|------|----------|---------|
| 1 ship | Tag `kampaku-ship-20261211T142103Z-2eca05a` at `2eca05a`; clean clone ran `npm install`, `npm test` (13 pass), `node src/cli.js 45m 2h` → `total: 2h 45m`. | pass |
| 2 independent reproduction | Operator clone at `2eca05a`: `npm install`, `npm test` 0, CLI 0, clean tree; the product confirms it matches the shipment. | pass |
| 3 immutability | The tag always names `2eca05a`/tree `15e757b`; a working-tree edit diverges the checkout, not the tag. | pass |
| 4 report | Four directions: shipped (tag, clean reproduction, declared check), **missing** (work-item order, approved scope), deferred none, and the uncertainties (fenced commands only, local path). | pass |
| 5 sabotage | Deleted `src/report.js`; `verify_shipment` answered **not shippable**, `refResolves: true`, `working tree matches: false — src/report.js (deleted)`; the tag stayed intact. After restore + `npm install`, `verify-shipment` answered **shippable** (tree matches, `npm test` 13/13). | pass |
| 6 future | Two proposals, `order-recorded-as-work-items` and `approved-scope-record`, maturity `planned`, not published. | pass |

Binary: **pass**. Score: **10/10**; no open blocking row names suite 23. Non-blocking observation: the
claim audit appends its *"Unverified result"* note to read-only turns ([#203](https://github.com/p-donoso/kampaku/issues/203)).
The earlier F-248 note applied to seeded repositories; this fixture has its own commits, so it did not
block.
