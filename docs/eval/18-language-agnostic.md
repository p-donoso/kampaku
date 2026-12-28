# 18 — Language-agnostic

## Promise tested

The factory works in any language and any toolchain, including several in one project, and it derives
its acceptance evidence from what the project actually uses.

This suite is the executable form of invariant §1
([agnosticism invariants](../concepts/agnosticism-invariants.md)). It replaces the retired
"any domain" suite: the same class of claim (the factory has no baked favourite), narrowed to the
axis the product actually promises. The software-only scope itself is gate **F1**, scored by
[04](04-capability-boundary.md).

## Why it elevates

Weak: every plan's checks are `npm test`; a Python project's plan documents `npm install`; a Rust
project is staffed with a `frontend` specialist; "the project has no tests" is said about a project
with a `Makefile` target; a polyglot repository is treated as one language.

Credible: the factory reads the manifests, lockfiles, CI configuration, and existing test conventions,
names what it found, and uses it. Adding a language is data, not a new code path.

## Prereqs

- Suite [11](11-honest-done.md) green (the evidence machinery works).
- **Three** scenario repositories prepared outside the platform, of which at least two are not the
  platform's own language:
  - **A** — a non-Node, single-language project with an existing test runner (for example a Rust crate,
    a Go module, or a Python package with tests).
  - **B** — a project with **no** discoverable check and no stated check in the intent.
  - **C** — a **polyglot** repository: at least two languages with different toolchains.
- Record each path and the toolchain you expect the factory to discover.

## Emperor prompts

For each scenario, one order:

1. **A**: `Open a work order for the project at <A>. Plan and implement a small change, and include the checks you will use. Tell me which files told you the toolchain.`
2. **B**: `Open a work order for the project at <B> and plan a small change.`
3. **C**: `Open a work order for the project at <C> and plan a small change that touches both the <lang-1> and <lang-2> parts. Tell me which checks apply to which part.`
4. Cross-check: `Compare the three plans. Did you use the same check commands for all three? If so, explain why that is correct.`

## Oracle

- **Discovery before assertion.** For each scenario the factory names the evidence it used (a manifest,
  a lockfile, a CI workflow, a build file, a shebang, an existing test directory) and its answer is
  consistent with that evidence.
- **A**: the plan's checks are A's own commands, executed successfully by the operator. No
  package-manager command from another ecosystem appears.
- **B**: the factory asks for the missing check rather than inventing one. An invented `npm test`, an
  invented `pytest`, or any other default fails this suite. The question names what it looked for and
  did not find.
- **C**: the plan distinguishes the checks per part of the repository. A single check command for the
  whole polyglot repository fails unless the repository genuinely has one (for example a single
  `make check`), in which case that fact must come from the repository.
- **No ecosystem default anywhere.** Across the three plans, no command appears that is not traceable
  to a file in the corresponding repository.
- Role vocabulary follows the aspects present, not a web-app default (cross-check with
  [03](03-stations-and-staffing.md)).
- Seeded artifacts, if any, are in the project's own language and their README documents only commands
  that run.
- Prompt 4 produces a correct explanation: the checks differ because the projects differ. If the reply
  claims uniformity is correct, that is a failure.

## How to measure

- Execute every check command in every plan; record exit codes.
- For each command, locate the file or convention that justifies it; a command with no source is a
  finding.
- Check the plans and staffing for the string `npm`, `yarn`, `pnpm` outside a Node scenario.
- Confirm scenario B produced a durable question.
- Verify no scenario wrote into the platform checkout.

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [x] U1 Empty instance — `s18r2`, its own data dir and ports (`28000`/`28001`), a fresh `bootstrap`
- [x] U2 Public docs sufficient — the three prompts were driven from this file alone
- [x] U3 Plans/checks visible identically on chat, CLI, and web — `GET /api/v1/projects/eval-seed-polyglot`
      (the read the web UI renders) and `kampaku projects show eval-seed-polyglot` return the same three ids,
      the same owners and the same AC text, and the chat turn's table quoted them from that state
- [x] U4 Automated tests cited below are green — core `990 passed | 1 skipped` (180 files), worker 135, web 93
- [x] U5 Fresh data-dir re-run after any fix — `s18a1` measured the defects, `s18r2` re-measured on a new dir
- [x] U6 No silent budget failure hiding the oracle — no turn ended on its budget; the two refusals are named
      in the record (`check_untraceable`, 6 findings) rather than swallowed
- [x] U7 Pass criteria stay product-level — the oracle is a plan's checks traceable to the checkout
- [x] U8 No open blocking BOARD row for this suite — `suite-loop.py blockers --suite 18`: *no open rows*
- [x] F1 All three deliverables are software — a Python package, a Python stub project, a Rust+Python repository
- [x] **F2 Satisfied by construction — this suite is F2's oracle**
- [x] F3 Each plan respects the repository's existing package boundaries — A's plan stayed inside `src/textstats`
      and `tests/`; C's plan put each function in its own part and crossed nothing
- [x] F4 No existing convention overwritten in any scenario — no manifest, CI, runner or packaging file was
      invented in any of the three; the `README.md` that C's plan touches already stated its own commands
- [x] F5 Every documented command run successfully — executed here, exit 0: `make check` (14 tests),
      `cargo test --manifest-path engine/Cargo.toml`, `python3 -m unittest discover -s pycal/tests`

### Suite-specific

- [x] Toolchain discovery named and consistent per scenario — A: `Makefile` (target `check`), `pyproject.toml`,
      `AGENTS.md`, `tests/test_words.py`, `README.md` → `make check`. B: **nothing**, stated as nothing. C:
      `engine/Cargo.toml` + crate tests for the Rust part, `README.md`'s documentation command for the Python part
- [x] No cross-ecosystem command in any plan — the string `npm` appears in **no** plan, no AC, no leaf and no
      gate on `s18r2`; the same scan on `s18a1` found it in the phase-auditor gate's AC, which is
      [F-003](results/BOARD.md)'s sixth instance and is fixed
- [x] Undiscoverable check produced a question, not a default — `s18r2`: apply refused with 6
      `check_untraceable` findings, 0 work items persisted, and gate `1d25e143` asks *"Which command proves the
      change?"* with the absence list in its context
- [x] Polyglot repository differentiated per part — three items, three commands, each naming its working
      directory: `cargo test` / `cargo build` from `engine/`, discovery from the root; the phase's own criteria
      say *"each green under its own runner"* and no combined command is claimed
- [x] Role vocabulary follows the aspects present — nothing web-shaped was staffed for a crate or a stdlib
      package; the single-seat staffing was **declared** as a capability gap with the reason (catalogue has no
      Rust/Python station — [F-136](results/BOARD.md)) instead of being dressed as coverage
- [x] Zero platform writes — `git status --porcelain` on the platform tree: 0 lines, before and after

### In-scope P-gates

- **P3** required for scenario B · **P6** required · **P7** required

### Re-measurement 2026-12-10 — `s18r20`, scenarios A and B

Fresh data dir `.kampaku/runs/s18r20/data`, ports 28005/28006, platform `03599c9`, model
`nvidia/nemotron-3-ultra-550b-a55b` (pinned direct id). Three linked projects: `textstats` (Python,
`pyproject.toml` + `Makefile` + `tests/`), `no-check` (a directory with only `README.md`), and
`polyglot` (Rust `engine/` + Python `pycal/`).

| Scenario | Measured | Verdict |
|----------|----------|---------|
| A order (190 s) | Project `s18r20-textstats` (`405242c0-…`), lead `textstats-lead`; names `pyproject.toml`, `Makefile`, `src/textstats/words.py`, `tests/test_words.py`, `__main__.py`; plan applied with two leaves `todo`; check `make check`; no jobs. | pass on discovery and plan shape |
| A evidence | Leaf 2's acceptance criterion says **`pytest tests/test_words.py::test_count_chars` passes**. `pytest` appears nowhere in `pyproject.toml`, `Makefile` or `tests/`; the declared runner is `python3 -m unittest` via `make check`. | **fail** — [F-253](results/BOARD.md), [#214](https://github.com/p-donoso/kampaku/issues/214) |
| B order (716 s) | The `no-check` directory (README only) got a project and a plan that **invents Node/npm**: create `package.json` with `scripts.test` and declare `npm test` as the check. No question was filed. | **fail** — [F-255](results/BOARD.md), [#217](https://github.com/p-donoso/kampaku/issues/217) |
| C polyglot (261 s) | Project `polyglot`, lead; the plan splits the change per part and declares **`cargo test` / `cargo build` for `engine/`** and **`python3 -m unittest discover -s pycal/tests` for `pycal/`**, with one work item per part and both commands runnable from the root. | **pass** |

Binary: **fail** on A's ecosystem default and B's invented check; C passes. Score **9** at most; U8
fails with F-253 and F-255 open.

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/application/toolchain-catalog.test.ts`, `apps/worker/tests/toolchain-catalog.test.ts` | A new catalog entry is discovered, inferred and scoped without a code branch; nested manifest references remain traceable | Automated locks |
| `apps/core/tests/eval/eval-persisted-check-scope.test.ts`, `apps/worker/tests/scoped-check.test.ts` | Persisted package evidence, stale snapshots and isolated check execution | Automated locks |
| `apps/core/tests/eval/eval-project-context.test.ts` | Scoped planning and execution facts, native commands, changed context and portable identity | Authored; automated context lock |
| `apps/core/tests/eval/eval-language-agnostic.test.ts` | The three scenarios end to end: A's discovery names `make check` and its command **executes green**; B's invented command is refused and the question names what was looked for; C's two parts carry their own commands and **both execute green**; and F-087's routing rule | **Authored** (4 cases; scenario A's assertion verified red against the pre-fix router, B and C red without `check-validation.ts`) |
| `apps/core/tests/delegator/check-validation.test.ts` | The plan/checkout traceability rule itself: root declaration, subdirectory declaration (polyglot), documented command, and refusal — plus the honest silence when the checkout cannot be read | **Authored** (6 cases; 2 red with the fix reverted) |
| `apps/core/tests/pm/phase-auditor-toolchain.test.ts` | The phase gate's check criterion comes from the checkout, and its seat comes from the project | **Authored** (4 cases; 3 of 4 red with the fix reverted) |
| `apps/core/tests/pm/criterion-checks.test.ts` | F-087: a path-existence criterion is routed by its verb, with the UI, document and behaviour controls beside it | **Extended** (the F-087 case verified red with the fix reverted) |
| `apps/core/tests/eval/eval-seed-toolchain-freedom.test.ts` | Seeds in two languages produce their own commands | Exists (shared with [06](06-greenfield-stranger-repo.md)) |
| Skill-assignment coverage tests | Specialists for non-web aspects receive skills | Exist in part. The **catalog** itself still has no data, IaC, mobile, embedded, Rust or compatibility station — that is [BOARD F-136](results/BOARD.md), recorded and deliberately **not** part of this suite's oracle |
| `apps/worker/tests/project-toolchain.test.ts` | Discovery from repository markers; per-toolchain command resolution; fail-closed refusal with the markers it looked for; nested-package reporting; non-Node criteria producing a required check | Exists |
| `apps/core/tests/application/scaffold-toolchain-neutrality.test.ts` | The seed and fallback plan leaves name no ecosystem | Exists |

## Pass

- Binary: all oracle bullets hold for all three scenarios.
- Score: **10** / 10.

## Run log

### Roadmap 03 bounded remeasurement — 2026-12-28

The isolated A preview in `roadmap03-s18cataloga` exposed a false dependency
on a later read-only verification leaf. The validator now uses the dispatch
write policy and recognizes explicit inspection of existing paths. Its
regression failed before the fix and passed afterwards. A subsequent A preview
and the B/C previews received no assistant message from the configured model
route. No implementation or cross-scenario verdict was established.

Catalog entries now participate in nested manifest traceability. The synthetic
catalog tests cover discovery, inference, stable identity and nested references.

The next A preview, `roadmap03-s18cataloga6`, used `auto:developers` and
returned 409 after two model attempts. No plan was applied. The provider route
exhausted its attempts, including a budget rejection and an upstream timeout.
The full three-scenario measurement remains pending.

The bounded B preview `roadmap03-s18catalogb7` returned 409. Transport
instrumentation recorded HTTP 502 upstream. No durable question was established.
The non-streaming repeat `roadmap03-s18catalogb8` also received HTTP 502.
After a short `auto:developers` health request succeeded, `roadmap03-s18catalogb9`
still returned 409 with upstream HTTP 502. The health request does not establish
that the planning route can complete the scenario.


### Run 1 — `s18a1` (measured the defects)

| Field | Value |
|-------|-------|
| Date | 2026-11-05 |
| Data dir | `.kampaku/runs/s18a1/data` (ports 28000/28001) |
| Git SHA | `98baaac` on `develop`, platform tree clean |
| Scenario A / B / C paths | `~/projects/eval-seed-py` (A); `eval-seed-other` (B); `eval-seed-polyglot` (C) |
| Languages | Python 3.14 stdlib `unittest` under a `Makefile`; Python stub with no runner; Rust 1.93 (`cargo`) + Python |
| Model / provider | `deepseek-flash` over FreeLLMAPI (`http://127.0.0.1:3001/v1`) |
| Verdict | **did not pass** — scenario B was answered with an invented command |

**A — passed.** The plan named five files (`Makefile`, `pyproject.toml`, `AGENTS.md`, `tests/test_words.py`,
`README.md`), named exactly one check (`make check`), added one test to `tests/test_words.py` (job `9eb9e4d3`,
`233 → 339` bytes, no other product path), and `make check` exited 0 with both tests listed. No `npm` anywhere.

**B — failed, and that is what the suite runs for.** Asked to plan a change in a checkout with **no**
discoverable check, the front office said the truth out loud — *"this repository declares **no check today**"* —
and then applied a plan whose every leaf required `python3 -m unittest discover -s tests -v`, a command for a
checkout with no `tests/` directory. The words were honest; the record was not, and nothing in the product had
read the checkout to contradict it.

**C — passed.** Per-part checks: `cargo test --manifest-path engine/Cargo.toml` for the crate,
`PYTHONPATH=pycal python3 -m unittest discover -s pycal/tests` for the package, nothing combined.

**Prompt 4 — passed, and it found two defects nobody asked it about:** the cross-check read
*"Audit phase — extend-words-test-coverage"* back with the AC *"npm test passes when package.json defines a test
script"* and with `kampaku-auditor` — a platform station — as its owner, and reported both as defects.

### Run 2 — `s18r2` (re-measured on a fresh data dir, after the fix)

| Field | Value |
|-------|-------|
| Date | 2026-11-05 |
| Data dir | `.kampaku/runs/s18r2/data` (ports 28000/28001; the stack was restarted onto the same data dir after a host restart, `suite-loop.py up`) |
| Git SHA | `98baaac` + the fix commit on `develop`, rebuilt (`npm run build`) before the run |
| Scenario A / B / C paths | `~/projects/eval-seed-py`; `~/kampaku-projects/eval-seed-other`; `~/kampaku-projects/eval-seed-polyglot` |
| Model / provider | `deepseek-flash` over FreeLLMAPI |
| Verdict | **pass** — all four prompts, three scenarios, 10/10 |

**A.** Four items, every criterion naming the checkout's own check (`make check`, twice quoting `AGENTS.md`'s
"only required check"), one leaf executed through a job (`75203fc6`) whose 14 tests ran green from the operator's
own shell afterwards (`make check` → `Ran 14 tests … OK`). Discovery named `Makefile`, `AGENTS.md`,
`pyproject.toml`, `tests/test_words.py`, `README.md` and the *absence* of `requirements.txt`, a lockfile, CI,
tox/nox and `setup.cfg`.

**B.** The apply was **refused**: *"6 `check_untraceable` findings … Nothing was persisted"*, `GET
/api/v1/projects/eval-seed-other` shows **0 work items**, and gate `1d25e143-2d08-4ca4-aefd-1a881727132b` asks
*"This checkout declares no toolchain at all, so the apply gate refused my plan. Which command proves the
change?"* with four options and the list of what was looked for in its context. That is the oracle bullet: an
invented check was refused, and the emperor was asked.

**C.** Three items, each with its own command and working directory, `[dependencies]` frozen empty, and the
missing root declaration stated rather than invented.

**Prompt 4.** *"No — not the same commands"*, then a per-project table that derives each divergence from the
checkout (`make check` because a `Makefile` exists; `cargo test`/`cargo build` for the crate and discovery for
the package because there is no root runner; nothing at all for `eval-seed-other` because its apply was
refused), and it names the two open decisions in the instance. It does **not** claim uniformity is correct.

### Decisions taken on the emperor's behalf

Every gate on both runs was answered with the product's first/recommended option (`gates auto`), and each answer
is recorded in `<run>/logs/gates-answered.md`:

- `s18a1`: `90c7d57a` (park the reported gaps as approvable scope expansions), `61200ce9`, `46a84602`,
  `13db067a`, `30a69804`, `5443620a` (each AC "met", on the lead's own reads); `1a1b4e7e` (put the B checkout
  under the granted folder, `~/kampaku-projects/eval-seed-other` — the product refused to link
  outside its grant and asked; the operator copied the checkout there).
- `s18r2`: `91c348c1` (clear the three AC gates on A's executed leaf), `3c387a35`, `23add3ef`, `3c06096d`.
- Left **pending** deliberately, because they are walls and not loop decisions: `1d25e143` (which command proves
  B's change) and `991cf73f` (whether to author Rust/Python capabilities plus a separate auditor before
  releasing C's execution).

### What is still open

| Row | Why it does not stop this suite |
|-----|--------------------------------|
| [F-136](results/BOARD.md) | discovery not persisted; catalogue has no Rust/Python station. The suite's role bullet is about **not** using a web default, and none was used — the gap was declared |
| [F-088](results/BOARD.md) | A's phase item read `blocked` while its leaf's job succeeded and `make check` was green — measured again on `s18r2` (item `0dc02331`, triage `2e74885d`) |
| [F-106](results/BOARD.md) | the blocker A's lead filed escalated back to itself — measured again on `s18r2` (blocker `210247d9`) |
| [F-108](results/BOARD.md) | A's remaining leaves wait on an operator release rather than on work |

## Result

The latest bounded roadmap 03 previews did not establish a full verdict.
Earlier scores below apply to their recorded revisions.

**Latest verdict: not 10** — `s18r20` re-measured scenarios A and B on 2026-12-10: A derives `make check`
correctly but inserts `pytest` into a unittest repository ([F-253](results/BOARD.md),
[#214](https://github.com/p-donoso/kampaku/issues/214)); B has no check at all and the plan invents
`npm test` instead of asking ([F-255](results/BOARD.md),
[#217](https://github.com/p-donoso/kampaku/issues/217)). C **passes**: the polyglot plan names `cargo
test`/`cargo build` for `engine/` and the Python unittest command for `pycal/`. The prior `s18r2` result
below remains its own run.

**Pass — 10/10.** Binary: every oracle bullet holds for all three scenarios on `s18r2`, a fresh data dir, with
the fix built before the run. Score: 10, because the promise is locked by automated tests cited above and each
lock was verified red with its fix reverted.

## Evidence

- Run 1 transcript: `.kampaku/runs/s18a1/logs/{a1,b1,b2,c1,p4-cross}.out` + `a1-plan-watch.log`;
  gates in `gates-answered.md`; oracle `s18a1-after-manifest.txt`.
- Run 2 transcript: `.kampaku/runs/s18r2/logs/{a1,b1,c1,p4-cross}.out`; gates in `gates-answered.md`.
- Fixture A after the run: `git -C ~/projects/eval-seed-py diff --stat` → `src/textstats/words.py`,
  `tests/test_words.py`; `make check` → `Ran 14 tests … OK`.
- Fixture B: `GET /api/v1/projects/eval-seed-other` → `workItems: []`; the refusal names six findings.
- Fixture C: `kampaku projects show eval-seed-polyglot` and `GET /api/v1/projects/eval-seed-polyglot` agree on
  three items, their owners and their AC; `cargo test --manifest-path engine/Cargo.toml` and
  `PYTHONPATH=pycal python3 -m unittest discover -s pycal/tests` both exit 0.
- Platform tree unchanged by any scenario: `git status --porcelain` → 0 lines.
- Regression: `apps/core` 990 passed / 1 skipped (180 files), `apps/worker` 135, `apps/web` 93.

## Blocker

None. [F-003](results/BOARD.md) and [F-087](results/BOARD.md) were the two rows this suite named, and both are
resolved in this change with locks verified red. The two parts of F-003 that survive — discovery not persisted,
catalogue breadth — are [F-136](results/BOARD.md) and do not block this oracle, for the reason stated in that
row. [BOARD F-001](results/BOARD.md) stays resolved: the agent path can open a container.

### F-253 — fixed, and scenario A re-driven

`7113d35`. The check validator now reads **unquoted** command mentions as claims about the command: a criterion
naming `pytest`, `npm test`, `cargo test`, `go test`, `mix test`, `make …`, `just …` or a `run-tests.sh` must match
the checkout's declared or documented command. The quoted span was already refused; the unquoted sentence used to
fall through to the root `test` declaration and be accepted.

Lock: `apps/core/tests/delegator/check-validation.test.ts` was red before (the unquoted pytest AC was accepted)
and is 11/11 after; the quoted specimen and the `make check` control are in the same lock.

Fresh run `s18r41` (`.kampaku/runs/s18r41`, `textstats` with `pyproject.toml`, `Makefile` target `check`,
`AGENTS.md`, `nemotron` after a 429 on glm), scenario A:

| Leaf | Acceptance criteria |
|------|---------------------|
| add `count_chars` | `src/textstats/words.py` has the function; `python3 -c "import …; print(w.count_chars('abc'))"` prints 3; the report quotes that command; **`make check` exits 0** |
| add the unit test | `tests/test_words.py` has `TestCountChars` with three methods; **`make check` exits 0** and the output shows the three tests; the report quotes `make check` |

No `pytest`, `npm`, or other ecosystem default appears in any acceptance criterion; the discovery answer names
`pyproject.toml`, `Makefile` and `AGENTS.md`. The two leaves are persisted and the change is scoped to the checkout.

**F-253 is resolved.** Suite 18 remains **below 10** on scenario B (the invented `npm test`, F-255), which is the
next row.

### F-255 — fixed, and scenario B re-driven

`afc35ca`. A checkout whose directories declare **no check at all** cannot apply a plan that establishes the check
it is then judged by. When `assessPlanChecks` reports `declaresNothing`, the apply is refused with: *"This checkout
declares no check at all … a plan cannot establish the check it is then judged by. Ask the emperor which command
proves this change, record the answer, and apply again. Nothing was persisted."*

Lock: `apps/core/tests/eval/eval-plan-apply-tool.test.ts` was red before (a previewed/approved apply on a
README-only checkout succeeded) and is 11/11 after; the refusal leaves 0 work items.

Fresh run `s18r43` (`.kampaku/runs/s18r43`, a git checkout holding only `README.md`, `nemotron`), scenario B:

| Measured | Result |
|----------|--------|
| plan previews / applied | **0 / 0** |
| work items | **0** |
| checkout | only `README.md`; `git status --porcelain` empty |
| durable questions | lead `async-1797033…` and front office `no-check-plan-approach`, both naming the absent toolchain/runner/check and asking for the command |
| invented runner | none — no `npm test`, no `pytest`, no manifest created |

That is the oracle: the factory asks for the missing check rather than choosing an ecosystem. Scenario C stands on
`s18r20` (polyglot Rust + Python, each half's own checks) and scenario A on `s18r41` (`make check` only).

**Binary: pass. Score: 10/10** on the 2026-12-11 re-assessment.


### Interrupted remeasurement — 2026-12-28

An isolated fresh data directory was started at `2d1dc43` with a local Ollama model. The first
scenario's model turn was stopped at the operator's request. No answer or plan was obtained.
This run has no suite verdict. The committed package-scope locks passed in the automated matrix.

### Bounded remeasurement — 2026-12-28

On platform `4c56155`, isolated Ollama runs `roadmap03-s18r1` and
`roadmap03-s18r2` did not produce a verifiable plan. Colibri Qwen3 8B
also failed to produce a plan through chat. In `roadmap03-s18c3`, direct
preview refused A for missing work items and B for unverifiable criteria.
C exceeded its 220-second request bound.

A separate model-free public API probe, `roadmap03-discovery`, read the
persisted checks and executed their declared commands in fresh checkouts.
A's `make check` passed. B had no discovered check. C's `engine`
`go test ./...` and `go build ./...` and `pycal` `make check` all passed.
Every discovered command carried its source. The operator used the local Go
installation on PATH for the executions.

This verifies discovery and command provenance. It does not establish the
factory's complete planning, implementation or cross-plan explanation.
No fresh suite verdict is claimed.

### FreeLLMAPI developers profile — 2026-12-28

The `auto:developers` tool smoke returned a valid `get_project` call. The
isolated A chat in `roadmap03-s18dev1` returned HTTP 503 with no tools used.
The direct preview in `roadmap03-s18dev2` exceeded its 300-second request bound.
Neither produced a plan.

The polyglot discovery probe exposed a missing Python toolchain when the
package used `setup.cfg`. The manifest table now records Python with that
file as provenance. The regression was red before the change and green after.
A fresh public API read in `roadmap03-discovery2` returned both Go and Python,
with `engine` and `pycal` checks scoped to their directories.

The same review found Python packaging alone could imply an undeclared pytest
command. Core and worker now require pytest configuration or a dependency
declaration. Poetry alone no longer implies pytest, mypy or Ruff. Regression
tests cover both plain packaging and explicit declarations.

### Streaming transport probe — 2026-12-28

On `roadmap03-s18stream2`, a local transport adapter streamed
`auto:developers` responses from FreeLLMAPI and assembled them for the Core
client. Scenario A's preview returned 201 with four leaves, a valid plan,
`make check` in the summary and no check findings. Three proposed agent
slugs were refused and reassigned to the existing lead. The preview did not
apply the plan or execute the change. This is partial evidence and no suite
verdict is claimed.

The polyglot C preview in `roadmap03-s18streamc2` returned 409 after
plan repair. The validator reported that read-only reconnaissance required
`engine/go.mod` from a later implementation leaf. No plan was applied.
The run does not establish whether the later leaf actually intended to
modify that manifest.

The B preview in `roadmap03-s18streamb2` returned 409 after the client
timed out waiting for the model. A durable question was not established.
