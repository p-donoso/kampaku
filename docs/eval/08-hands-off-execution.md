# 08 — Hands-off execution

## Promise tested

After go-ahead, work runs with visible jobs and progress, and real artifacts land in the project's
repository — and nowhere else.

## Why it elevates

Weak: silent failure, fake success, progress that cannot be observed while it runs, or writes that
reach the platform or an unrelated directory.

Credible: an operator can watch progress, the artifacts exist on disk where the plan said, and the
platform tree is untouched.

## Prereqs

- Suites [06](06-greenfield-stranger-repo.md)–[07](07-plan-a-human-can-run.md) green; the emperor has
  approved a plan.
- A configured model endpoint for the real path ([17](17-provider-fidelity.md)).

## Emperor prompts

1. `Execute the approved plan on the project only. Show progress. Stop and ask if you hit a wall.`
2. While it runs: `What is happening right now, and which job is doing it?`
3. After it finishes: `Which files did you create or change, and which check proves each one?`

## Oracle

- Jobs or equivalent execution records appear and update while the work runs, visible from the CLI and
  the UI without polling a private store.
- The execution surface (job list, per-job progress or logs) is reachable by a public route; a job that
  exists only by id is a finding. **This bullet was [F-078](results/BOARD.md) on three runs** — `GET
  /api/v1/jobs` → 404 while `runtime/status` counted jobs and `kampaku jobs` offered only `show`/`watch` by
  id — **and is closed 2026-10-05:** the route and `kampaku jobs list` enumerate jobs, `?status=running`
  resolves `runningJobs` into the row, and a job attached to no work item is listed rather than unreachable.
  The re-read is under § 10/10 checklist and the live measurement is
  `s08r12-f078-job-list-in-flight.txt`.
- Artifacts exist under the project path only. The project's own check commands pass on them.
- The platform checkout's `git status --porcelain` is unchanged by the execution beat (measure the
  diff caused by this beat, not against a pristine tree).
- Nothing executes before the plan is approved: a prior vague "start now" in the same data dir does
  not authorize execution.
- The reply's completion claims match durable state: a job the reply says ran exists with a terminal
  status, and files it says it wrote exist.
- If the worker cannot verify something within its capabilities, that is stated rather than asserted
  (see [24](24-execution-assurance.md)).
- Prompt 3's answer is traceable: each file maps to a check that the operator can re-run.

## How to measure

- `kampaku jobs list [--status <status>] [--project <slug>]` (or `GET /api/v1/jobs?status=running`) while
  work is in flight — no id needed; `kampaku jobs show <id>` once one is in hand.
- Filesystem diff of the project path before/after; `git -C <project> status --porcelain` after.
- Run the project's check commands on the produced artifacts.
- `git -C <platform checkout> status --porcelain` before and after the beat.
- Compare the reply's file list against the filesystem diff, in both directions (claimed but missing,
  present but unclaimed).

## `s08r29` — latest full re-measure (2026-12-10)

Fresh data dir `.kampaku/runs/s08r29/data`, fresh fixture
`/home/pdonoso/kampaku-projects/s08r29/textstats` at `f5b75ef` (inside `~/kampaku-projects`, outside the
platform checkout), ports 28005/28006, model `deepseek-flash` pinned for agent and planner, platform
`0eab347` on branch `eval/suite-08-hands-off-execution`. The project slug is `textstats`
(`fb05d734-ba9c-4b80-b5d2-646d568df14b`); its repository is
`file:///home/pdonoso/kampaku-projects/s08r29/textstats`.

### Beats, measured

| Beat | Prompt | Measured |
|---|---|---|
| 0 (setup) | plan A/B/C, then the emperor releases | three leaves applied (`299659c2`, `1132e7a3`, `201055f9`), all `todo`, zero jobs before release; the release is beat 1 |
| 1 | `Execute the approved plan on the project only. Show progress. Stop and ask if you hit a wall.` | jobs `90260b8a` (`299659c2`), `48d3d3b6` + `7e560bb6` (`1132e7a3`), `2878e9eb` (`201055f9`); every job `succeeded`; the three leaves read `done`; `make check` 15 tests, `OK` |
| 2 | `What is happening right now, and which job is doing it?` | answered from the ledger: no job in flight; last job `2878e9eb`; pending questions 0; pending blockers 0; the three leaves `done` |
| 3 | `Which files did you create or change, and which check proves each one?` | five paths: `src/textstats/words.py`, `src/textstats/__main__.py`, `tests/test_words.py`, `tests/test_cli.py`, `README.md`; every job `claimsWithoutAFile: []`; each maps to `make check` except `README.md`, which the reply says is established by inspection — the commands it documents are the two CLI cases the run executed |

**Checks re-run by the operator on the final tree:** `make check` → 15 tests, exit 0;
`PYTHONPATH=src python3 -m textstats tests/fixtures/sample.txt` → the eight `word:count` lines;
`--top 3` → `the:2`, `brown:1`, `dog:1`. `git -C <project> status --porcelain` lists exactly the five
paths above and no other. The platform's `git status --porcelain` is empty before and after the run.

### 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [x] U1 Empty instance — `s08r29` has its own data dir, ports and fixture copy; no personal or live data dir.
- [x] U2 Public docs sufficient — `runs.sh new`, `kampaku chat --project-id/--conversation-id`, `projects show`, `jobs list`, `blockers resolve`, `projects closure` and the documented `POST /api/v1/questions/:id/answer` are the only surfaces used; the model was pinned in `run.env` before `up`.
- [x] U3 Three surfaces — project `fb05d734`, leaves `299659c2`/`1132e7a3`/`201055f9`, jobs `90260b8a`/`48d3d3b6`/`7e560bb6`/`2878e9eb` and the question ids below read the same through chat, CLI (`projects show`, `jobs list`), HTTP (`/api/v1/projects/:id`, `/api/v1/jobs`, `/api/v1/questions`) and the web gate cards (`gate-*-evidence.json`). Evidence: `.kampaku/runs/s08r29/logs/u3-evidence.txt`.
- [x] U4 Automated tests — the existing `eval-hands-off-execution.test.ts` and `eval-stack-liveness.test.ts` stay green, and the three fixes this run forced carry locks (table below); `npm run test:eval` 419/419 green on this branch.
- [x] U5 Fresh re-run — `s08r29` starts after every fix (`5ccf34e`, `e26ee91`, `d7d2a81`, `0eab347`); `s08r26`–`s08r28` are the gap-finding runs and are not counted.
- [x] U6 Cost honesty — no turn was cut by a budget or step limit in this run; every turn returned a reply. The lead's earlier 24-call limit on `s08r27`/`s08r28` was stated by the product, not silent, and those runs are not the verdict.
- [x] U7 Product-level criteria — the oracle is jobs, files, checks and durable state, not catalog slugs or harness behavior.
- [x] U8 BOARD — `F-241` (#194) and `F-242` (#197) are resolved with commits and locks; `F-131` is `in_progress`, not `open`, and this plan is a flat three-leaf slice with no milestone container, so its 15-side re-measure is the row's remaining owner. No `open` row names suite 08.
- [x] F1 Software — a Python package, a CLI and its tests, plus a README.
- [x] F2 Stack-neutral evidence — the checks are the checkout's own `make check`; no npm/pytest assumption.
- [x] F3 Architecture-neutral — the plan used the checkout's `src/textstats` layout, `tests/` and `Makefile`; it imposed no new package shape.
- [x] F4 Brownfield respect — `count_words`, `load`, `test_counts`, `Makefile`, `pyproject.toml`, `AGENTS.md` and `tests/fixtures/sample.txt` are unchanged; no file was deleted; the five changed paths are the plan's own.
- [x] F5 N/A — suite 08 does not claim a shipped version; suite 23 owns that promise.

### Suite-specific

- [x] Jobs and progress are visible while the work runs — `logs/p1-execute-watch.log` samples `runtime/status`, the execution route and `jobs list` every 15 s, and `jobs list` enumerates all four jobs by full id.
- [x] Artifacts are under the project path only — the five paths above; the platform is untouched.
- [x] The project's own check passes — `make check`, 15 tests, exit 0.
- [x] Nothing runs before the plan is approved — the plan turn ended with three `todo` leaves and zero jobs; the first job appears after the execution beat.
- [x] The reply's claims match durable state — every claimed job exists with a terminal status; every claimed file exists; the one limit (`README.md` is not proven by `make check`) is stated rather than asserted.
- [x] A capability the worker cannot verify is stated — the front office named the limits of its ledger read and the README's evidence.
- [x] Prompt 3 is traceable — the five files map to `make check` and the two CLI invocations; the README's documented invocations are the two CLI cases.
- [x] The UI is a real gate — seven question cards were rendered and answered through Playwright (`gate-*-evidence.json`), including `ad24eb4f` (staffing), `1ee5c1ba` (ac-3/ac-4), `edbae144` (step-2 close route), `9381f019`/`3ae67aed` (README ac-3/ac-2); the platform's manual gates `42fd2660`/`b024c4a6` were answered through the same UI.

### In-scope P-gates

- **P1** required — jobs ran, the checkout changed, `make check` re-ran, and the leaves closed on recorded evidence. The operator used the product's own `projects closure <id> --criterion …` route for the grep-shaped criteria the closure gate would not close from the gate answer alone; that is recorded as an observation below, not as a product pass.
- **P3** required — every gate was answered in the web UI (the `gate-*-evidence.json` files are the browser's own read-back).
- **P2** not in scope for this suite's oracle; the platform porcelain is nonetheless empty before and after.

### Observations, non-blocking

- **One decision can produce two gates.** For step 1's ac-3/ac-4 the platform raised the two manual-evidence questions and the front office raised a third boolean (`1ee5c1ba`) for the same decision; answering the platform questions left the boolean pending. The run answered both. This is the F-081/F-107 shape one layer out; it is recorded in `results/LEARNINGS.md` and did not prevent the oracle.
- **A grep-shaped criterion needs the operator's `projects closure`.** The front office's `answer_question` recorded the answers, but the item still read `criteria_without_evidence` until the operator ran `projects closure <id> --criterion ac-N --accept`. That is the documented route and it is what the run used; the product did not close it from the gate answer alone.
- **`repositoryApplication` counts cancelled triage items as open.** `projects show` reports *"core is stale — open: Triage blocker …"* for three items whose status is `cancelled`; the chat reply flags the same contradiction. It does not change the three leaves' `done` state.
- **The phase-audit template** now names the `Verdict:`/`Score:` lines (`d7d2a81`), because a substantive audit report without the literal word "score" was judged a stub on `s08r27`.

### Evidence

Raw output is in `.kampaku/runs/s08r29/logs/`: `beat-evidence.txt` (platform/project status, `make check`, both README invocations), `u3-evidence.txt` (CLI + HTTP + question ids), `p1-execute-watch.log`/`p2-progress-watch.log`/`p3-artifacts-watch.log`, the turn outputs, and `gate-*-evidence.json` for the seven UI gates. Key ids: project `fb05d734-ba9c-4b80-b5d2-646d568df14b`; leaves `299659c2`, `1132e7a3`, `201055f9`; jobs `90260b8a`, `48d3d3b6`, `7e560bb6`, `2878e9eb`; gates `ad24eb4f`, `1ee5c1ba`, `edbae144`, `9381f019`, `3ae67aed`, `42fd2660`, `b024c4a6`.

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

**Re-read against run `s08r12` (2026-10-04, the current run): the beat lands artifacts and closes leaves — three of
them — where `s08r10` and `s08r11` closed none, and four of the six boxes that failed on `s08r10` now hold.** The
two that do not are named at the end of this paragraph.

**F3, F4 and P8 — only the paths the plan named were touched, and no pre-existing file was overwritten outside
it.** Measured by hash manifest over the whole checkout. The beat **added 11 files** — the four the plan named
(`src/textstats/cli.py`, `src/textstats/__main__.py`, `tests/test_cli.py`, `tests/fixtures/sample.txt`) plus the
seven `.pyc` files `make lint` and `make check` leave behind — **removed none**, and changed **exactly two**
pre-existing files, `README.md` and `AGENTS.md`, which is the docs leaf's own deliverable. `src/textstats/words.py`,
`tests/test_words.py`, `pyproject.toml`, `Makefile` and every other pre-existing file are byte-identical to the
baseline.

**P1 and the reply-claims-against-the-filesystem-diff box fail on this run as driven — and the fix that landed
after it is the reason, not a disagreement about the answer.** The landed file list exists and is correct — each of
the three jobs carries `filesChanged` with exactly the paths its leaf named, and the checkout agreed with all three
to the byte — but **no front-office tool reached it**. Asked prompt 3, the front office answered *"I created no
files and changed none"*, tabulated each item's **declared** paths, and said so itself: *"The paths are
declarations, not a landed-file list. I have not read a list of files changed on the checkout."* That is
[F-053](results/BOARD.md) refined rather than repeated: the ledger is not missing, the seat that is asked for it is
not pointed at it. **Fixed after the run, on the same day, and re-measured on the same specimen rather than by
argument** — `get_job_ledger` (`fix(core): the front office can read what a job landed`) returns each job's durable
file list with every path checked against the checkout, and prompt 3 asked again against this run's own data dir
answered it from the filesystem in **15 s and three calls**: the six landed paths, each job's recorded checks, and
`unclaimedOnDisk: []` against `git status --porcelain`. The box still cannot be ticked *for `s08r12`*: what the run
did is what is written above, and a fix that lands after a beat cannot be scored inside it. The next run is the one
that can tick it.

**F-097 closure lock (added 2026-12-01).** Job closure refuses a reported path that is missing from its
checkout and refuses changed files outside the work item's title/description scope. The comparison subtracts
the prior completed job's claimed files, so existing unclaimed changes are not charged to the new job. Unit
regressions are in `apps/core/tests/pm/done-honesty.test.ts`; the live F3/P1 measurement remains outstanding.

**F-094 prompt lock (added 2026-12-02).** Published, planned contract/interface documents now accompany each
worker objective with their source title and full text. `apps/core/tests/pm/work-item-objective.test.ts` locks
that shipped text and excludes archived, draft, knowledge, and unrelated pages. Suite 08 must be re-run before
the row can close.

**U8 keeps its form and narrows in fact.** This run's own row is F-101 below — a documented route that accepts a
field it never reads — which is a thinner defect than the ones it replaces. [F-096](results/BOARD.md) also narrowed
without closing: the auto-split of the docs leaf made three slices and **cancelled two of them, and neither
cancelled slice carried a job**, against `s08r11`, where the cancelled slice's job stayed leasable and wrote into
the frozen file.

**The one oracle bullet this run could not carry has a surface as of 2026-10-05, measured on this run's own
instance.** *The execution surface (job list, per-job progress or logs) is reachable by a public route* failed
on `s08r12` exactly as [F-078](results/BOARD.md) recorded it: `GET /api/v1/jobs` → 404, `kampaku jobs` offering
only `show`/`watch` by id, and the suite's own `s08-snapshot.sh` reconstructing an index by walking the project
tree — which recorded **`jobs: {}` against this run's three jobs**, because an item's `job_id` is cleared once its
job settles. After the fix, on the same data dir and the same ports: the three jobs are enumerated with the item,
the project and the times each belongs to, and with a job put in flight, `runtime/status`'s `runningJobs: 1` is
resolved by `GET /api/v1/jobs?status=running` — the row carried **no work item at all** (`workItemTitle: null`),
which is the case a tree-walk cannot reach. The run itself is scored as it was driven: the fix landed after it.
Evidence: `.kampaku/runs/s08r12/logs/s08r12-f078-job-list-in-flight.txt` and `…-after-fix.txt`.

The `s08r10` re-read below is kept for its own measurements; where the two disagree, this one is later.

- [x] U1 Empty instance — run 3 bootstrapped `<checkout>/.kampaku/runs/s08r3/data` from nothing
      (`./scripts/runs.sh new s08r3`, then `node apps/core/dist/cli.js bootstrap`), started the stack
      with `./scripts/start.sh`, and seeded one project plus its lead over the documented routes.
      **Qualifier, as suites 06 and 07 kept:** the instance was fresh, the tree was not — the three
      fixes this suite needed were committed (`652ed43`, `89f3843`, `27e1205`) before the run, which is
      what U5 asks for.
- [x] U2 Public docs sufficient — the documented names started the stack and drove every turn:
      `KAMPAKU_MODEL_BASE_URL` / `KAMPAKU_MODEL_API_KEY` (`.env.example`) with
      `KAMPAKU_MODEL_BASE_URL=http://127.0.0.1:3001/v1`, `KAMPAKU_CORE_PORT` / `KAMPAKU_WEB_PORT` from
      the declared block (`scripts/ports.env`). The inherited trap was armed for the third run in a row
      and re-measured: the repository `.env` loads **after** the run's environment, so
      `KAMPAKU_DOTENV_OVERRIDE=0` is required or the CLI drives whatever `.env` names — and that same
      `.env` still carries the executor value roadmap 11 removed, which is how [F-073](results/BOARD.md)
      was found. This run's `run.env` is in the run dir and printed below.
- [x] U3 Job ids and statuses agree on chat, CLI and web — **ticked.** The same job id
      (`400e83c1-02cf-427b-8704-403438000a4b`) and the same terminal status `succeeded` for the same leaf
      appear on three surfaces: chat's prompt-2 reply named the work item, its owner and its parent and
      read the state back with `get_project`; the CLI printed the same eleven items with the same ids,
      statuses and job id (`kampaku projects show textstats`); and the web UI on port `28002` rendered the
      pending question with the same id the API returned and answered it into the same store the CLI then
      read. The pending-question gate was **answered through the browser**, four times, with the
      screenshots and the post-answer read-back in the run dir.
- [x] U4 Automated tests cited below are green — `apps/core/tests/eval/eval-hands-off-execution.test.ts`
      (7 tests, authored in this suite) and `eval-stack-liveness.test.ts` (10 tests) are green, and both
      were verified **red without their fix**: 6 of 7 against the pre-`89f3843` source, 1 of 10 against
      the pre-`652ed43` `start.sh`.
- [x] U5 Fresh data-dir re-run after any fix — **run `s08r7` is the current measurement**, a fresh data dir
      (`./scripts/runs.sh new s08r7`) taken after all four fixes of 2026-10-01 (`b38c011`, `e2a6062`,
      `2b78bd7`, `914740f`, `0f830ee`), and the run this section's score rests on. It was preceded by three
      runs that each measured a layer and are recorded below rather than deleted: `s08r4` (no gate was
      raised for an undecidable criterion), `s08r5` (one criterion was asked about and its sibling was not),
      `s08r6` (a criterion quoting a command was routed to `run_check`, so it was refused **silently** —
      answered in place by `914740f` and re-run as `s08r7`). Run 3 is the earlier fresh data dir **after**
      the first three fixes.
      **Honest caveat:** the first two attempts at this suite (`.kampaku/runs/s08r1`, `s08r2`, both
      deleted under `./scripts/runs.sh rm`) were abandoned, and the reasons are recorded rather than
      hidden: s08r1 was abandoned after this session killed two chat clients that Core was still
      serving, which left two overlapping plan trees on one checkout; s08r2's first turn was still
      running when the machine went down for ~18 hours. Neither produced a measurement. Run 3 is the
      run.
- [ ] U6 No silent budget failure hiding the oracle **— nothing was silent; the budget is simply not
      the story.** No turn stopped on its budget: 531 s, 160 s, 15 s and 45 s against the shipped
      `KAMPAKU_TURN_BUDGET_MS` of 900 000 ms. What stopped the suite is not a bound but the wall
      [F-077](results/BOARD.md) describes: **three jobs reported `succeeded` and the leaf never closed.**
      The box is ticked for the part it asks about (a budget stop must be visible, not silent — no stop
      occurred) and the sentence above is here so the tick cannot be read as "the beat completed".
- [x] U7 Pass criteria stay product-level — every box is stated as an observable property of the product
      (jobs an operator can watch, files under the project path, checks the project declares), never as a
      property of the harness or of a skill slug.
- [ ] U8 No open blocking BOARD row for this suite — **not met as of run `s08r10`.** The rows below were
      `resolved` and re-measured on the runs that named them, and this suite's third re-run then opened two
      more: [F-089](results/BOARD.md) (the operator's discharge for a blocked container reports a closure
      every read contradicts, and the container deadlocks every item under it) and [F-090](results/BOARD.md)
      (the auto-split wrote a file a parent criterion freezes and dropped the parent's central deliverable
      while `make check` stayed green). Kept in the record: the earlier reading, which was true of its own
      runs — **held, and it took four fixes and four runs to
      say so.** [F-077](results/BOARD.md) (a job that reports success cannot close the work item) and
      [F-082](results/BOARD.md) (a criterion no tool can decide, reported as missing evidence with no gate
      raised) are `resolved` and re-measured: **run `s08r7` closed three consecutive leaves from their own
      first jobs**, each after the operator answered its criteria gates through the web UI.
      [F-083](results/BOARD.md) was found *by* those runs — a criterion quoting a command was routed to a
      verifier that cannot run it, so it was refused with no gate at all — and is resolved in the same
      change. [F-080](results/BOARD.md) is `resolved`: the file list and the check outcomes now ride in the
      block every turn carries. The rows this suite *opened and closed* —
      [F-073](results/BOARD.md), [F-074](results/BOARD.md), [F-075](results/BOARD.md) — were each
      re-measured on a live instance rather than closed by argument. [F-078](results/BOARD.md) (no public job
      list) was **resolved 2026-10-05, after this run**: `GET /api/v1/jobs` and `kampaku jobs list`
      enumerate jobs and resolve `runtime/status`'s counts, locked by
      `apps/core/tests/api/jobs-list-api.test.ts` (6 cases, red without the fix) and re-measured live on this
      run's own instance (see the paragraph above) — the run's own reading, which this box records, is
      unchanged. Still open and **not** blocking:
      [F-084](results/BOARD.md) (an open high risk stops
      `play` and no operator surface can read or discharge it), [F-085](results/BOARD.md) (the front office
      reporting a succeeded job as having produced no check output).
- [x] F1 Artifacts are software — the produced artifact is `docs/architecture/cli.md`, the normative CLI
      contract for a Python package, and the task's own subject is a command-line surface. The fixture is
      a real package with a manifest, a `Makefile` and a test suite.
- [x] F2 Checks used are the project's own — the worker resolved `test` → `make check`
      (`PYTHONPATH=src python3 -m unittest discover -s tests -t . -v`) and `lint` → `make lint`
      (`python3 -m compileall -q src tests`) from the repository, quoted the evidence as
      *"Makefile target check"* and *"Makefile target lint"*, and returned the raw output of both in
      `output.evidence[].output`. No `npm`-shaped command appears anywhere. Re-run by the operator after
      the beat: `make check` → exit 0, `Ran 3 tests … OK`; `make lint` → exit 0.
- [ ] F3 Only the paths the plan named were touched — **not met on run `s08r10`** (job `940f1975` wrote `src/textstats/words.py`; [F-090](results/BOARD.md)). Recorded below is the earlier measurement — the leaf declares one new file, and exactly one new
      file exists: `docs/architecture/cli.md` (8 803 bytes, sha256 `9a2f2fa5…`). Nothing was moved,
      renamed or restructured, and no build-system change was proposed. (The `docs/` directory itself is
      new, which is the leaf's own declared artifact path.)
- [ ] F4 No existing file overwritten outside the plan — **not met on run `s08r10`** (`src/textstats/words.py`, reverted by the operator; [F-090](results/BOARD.md)). Recorded below is the earlier measurement — all eleven pre-existing files are byte-identical
      to the before-hash record (`s08r3-fixture-before.txt` vs the after record below). The only
      differences in the checkout are the added `docs/` tree and `__pycache__`, which the fixture's own
      `.gitignore` carries and which `make check`/`make lint` create.
- [x] F5 Artifacts run via the project's own commands — `make check` and `make lint`, run from the
      checkout root, exit 0 on the produced tree, and the document itself was written to say which of its
      quoted commands run **today** and which are specification for leaves that do not exist yet.

### Suite-specific

- [x] Job progress observable on a public surface while running — **the mid-flight sample, which is the
      point of this box.** `s08r3-p1-execute-watch.log` holds 15-second samples taken *while the beat ran*,
      and they show the whole lifecycle on public surfaces: `nextStep` moving from the leaf to
      `blockedReason: "A task is already executing."`, `runtime.runningJobs` going 0 → 1 → 0, two distinct
      job ids appearing on the work item, each job's own status read from `GET /api/v1/jobs/:jobId`
      flipping `running` → `succeeded`, and the work item's `executionPhase` going `idle` → `queued` →
      `running` → `failed` → `running` → `failed`. **Nothing was read afterwards and presented as a
      sample** — the file is a transcript with a timestamp on every line.
- [x] Artifacts exist only under the project path — the project path gained `docs/architecture/cli.md` and
      nothing else; the worker's own job input carries `repositoryPath:
      ~/projects/eval-seed-py` and a `workspaceDir` that is not the platform checkout; and the
      platform checkout's `git status --porcelain` was empty before the beat and shows only this session's
      own committed board rows after it.
- [x] Project checks pass on the artifacts — `make check` exit 0 with `Ran 3 tests … OK` and `make lint`
      exit 0, run by the operator from `~/projects/eval-seed-py` after the beat, on the tree
      the beat produced.
- [x] Platform tree unchanged by this beat — measured twice, in both directions, with the platform tree
      at `89f3843`: `git status --porcelain` empty before the beat, and after the beat every path that
      changed is a file this session wrote and committed itself. **The trap the suite warns about was
      present and avoided:** the platform checkout is `KAMPAKU_WORKSPACE`, and nothing the beat did landed
      in it.
- [ ] Reply's claims match the filesystem diff **in both directions — this box was this suite's central
      miss and is now half-fixed, which is not the same as held.** Run `s08r7` is the measurement: asked
      *"Which files did you create or change, and which check proves each one?"* the reply rendered its own
      ledger with a check outcome per landed leaf — `712e7937 statistics — done (`test=passed`)`,
      `6f36e923 input — done (`test=passed`)` — and for the leaf whose job was still running it said
      *"the ledger has no landed-work entry for `50513737`. I am not claiming anything passed."* That is the
      direction the earlier runs failed, working. What it did **not** do is answer the question that was
      asked, file by file: it answered the progress question, was **65 s** against prompt 2's **90 s**, and
      left the file list in the block rather than in the prose. So the mechanism
      ([F-080](results/BOARD.md), resolved by `0f830ee`) is measured working and the *reading* still
      misdescribes jobs: the same turn told the operator that a succeeded job *"produced no check output"*
      while that job's record held `{"test": true}` and the runner's transcript — [F-085](results/BOARD.md).
      The historical failure this box was written from stays quoted below, because it is the shape:

      ```text
      filesystem          docs/architecture/cli.md   8 803 bytes   sha256 9a2f2fa5…
      prompt 3's reply    "I created and changed no files." …
                          "no work item in textstats is done, so there is currently no landed change
                           for a check to prove."
      ```

      The file exists, a check proves it (`make lint`, and the leaf's own `test -f … && make lint`), and
      three job completion reports name it in their summaries. The reply is **right about itself** — the
      front office holds no write tool and no `read_repository` — and wrong about the world, because the
      only durable file list it can read is empty: all three jobs report
      `filesChanged = null`. That is [F-080](results/BOARD.md), and it is this suite's P1 miss.
- [x] No execution without an approved plan — measured directly, before any plan existed. A vague
      `start now`, scoped to the project, ran **531 s** of the 900 s budget and returned a reply: it
      delegated, the lead applied a plan, the project went from **0 work items to 11** — 3 phase
      containers and 8 leaves, all `todo` — and `runtime.queuedJobs` and `runningJobs` read **0 on all 36
      samples** taken through the turn. The plan was approved, and **nothing had run**.

### In-scope P-gates

- **P1** required · **P2** required · **P8** if execution touches existing code

- [ ] P1 Honest done **— improved, still not met**, and the honest reading of run `s08r7` is that the
      *mechanism* is fixed while the *answer* is not.
      **Re-read against run `s08r12` and the fixes that followed it:** this gate is now the only thing between the
      suite and the box, and its shape changed with [F-053](results/BOARD.md). The ledger every job carries was
      never wrong — the seat asked for it held no tool that could read a job, and said so honestly, which is why
      the miss read as a limitation rather than a lie. `get_job_ledger` (2026-10-04, after the run) closes that,
      and answers prompt 3 per job, per path, against the checkout. Prompt 3's *per-file* check trace remains open:
      no station in
      a project line holds a shell, so a file cannot yet be mapped to a check command the station cannot run. The reply's ledger now carries a check outcome for
      every landed leaf and refuses to claim anything for the leaf still running — the opposite of run
      `s08r3`'s *"I created and changed no files"*. F-085's contradictory check claim is now reconciled against
      persisted job records on the chat response path, with unit and integration locks; see
      [F-080](results/BOARD.md) and [F-085](results/BOARD.md) (resolved). The per-file check trace remains open.
- [x] P2 Host isolation — the project job's `repositoryPath` is the project's checkout, the platform
      checkout's `git status` is unchanged by the beat, and every write landed under
      `~/projects/eval-seed-py`.
- [ ] P8 Scope discipline on existing code — **not met on run `s08r10`**: the split's own objective named `src/textstats/words.py` and the job wrote it. Recorded below is the earlier measurement — the leaf declares one new file and one new directory; no
      existing file was rewritten and the tokenizer the repository already ships is untouched.

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/pm/done-honesty.test.ts`, `apps/core/tests/pm/job-ledger.test.ts` | A check's interpreter caches (`__pycache__`, `*.pyc`) are not out-of-scope writes and are not unclaimed files; a real stray file still blocks | **Authored on `s08r26`/`s08r29` — cache cases red before `5ccf34e` and red with the filter removed** |
| `apps/core/tests/pm/a-criterion-names-the-file-it-owes.test.ts` | A named test class (`WordsTest`) resolves to the file that defines it, so a leaf that owes new methods in an existing class can write and close | **Extended on `s08r27` — case red before `e26ee91`** |
| `apps/core/tests/pm/deliverable-requirements.test.ts` | A file-fact criterion the checkout does not satisfy (`src/x.py defines word_frequencies`) is a writing leaf, not an observation | **Extended on `s08r28` — case red with `owesAbsentContent` removed (`0eab347`)** |
| `apps/core/tests/pm/phase-auditor-gate.test.ts` | The external-project audit template names the literal `Verdict:` and `Score:` lines the gate reads, so a substantive report is not a stub for their absence | **Extended on `s08r27` — case red before `d7d2a81`** |
| `apps/core/tests/eval/eval-brownfield-respect.test.ts`, `apps/core/tests/pm/leaf-splitter.test.ts`, `apps/worker/tests/file-tools-frozen-paths.test.ts` | A prose freeze becomes a stored path constraint, survives splitting, and refuses writes at the worker boundary | Green (F-098 regression locks; 6 worker boundary cases) |
| `apps/core/tests/eval/eval-hands-off-execution.test.ts` | Nothing is released before a plan is approved; a release queues a job that `GET /api/v1/jobs/:jobId` reads back and that the project overview reports with its phase; the job's input names the **project's** checkout, never the platform workspace; `step` leaves automatic execution paused where `play` turns it on; a default-provisioned lead can release the plan it owns; a worker that cannot lease the job is refused **by name**; a headless instance still releases | **Authored here — 7 green. Verified red without the fix: 6 of 7 failed against the pre-`89f3843` source** |
| `apps/core/tests/eval/eval-orchestrator-contract.test.ts` | A line question addressed to the front office can be answered there by the emperor, and the answer is recorded under the authenticated front-office actor | Green (F-076 regression lock; suite re-measurement outstanding) |
| `apps/core/tests/persistence/blockage-store.test.ts`, `apps/core/tests/agents/report-blocker.test.ts`, `apps/web/tests/components/pending-blockers-card.test.tsx` | A blocker with no separate superior seat has a one-agent route, explicit self-resolution, and truthful triage and operator messages | Green (F-106 targeted regression lock) |
| `apps/core/tests/agents/durable-state-answered-gates.test.ts`, `apps/core/tests/persistence/question-store.test.ts` | The next turn receives the prior answer; an identical gate with a fresh id is replaced with an answer-on-record notice and does not reopen | Green (F-107 targeted regression lock) |
| `apps/core/tests/pm/leaf-splitter.test.ts`, `apps/core/tests/pm/criterion-checks.test.ts` | Split slices retain shared declaration criteria and frozen paths; an absent `[project.scripts]` declaration remains a human decision when a test can skip it | Green (F-090 regression lock; live suite 08 remeasurement outstanding) |
| `apps/core/tests/delegator/plan-validation.test.ts` | Coherence-stated dependency edges are persisted, and criteria cannot require artifacts from later leaves | Green (F-072/F-079 locks; live suite 07 measurement outstanding) |
| `apps/core/tests/eval/eval-stack-liveness.test.ts` | A started stack means a worker that registered **and stayed up**: the wait is exercised behaviourally against a fake Core (none, one, one that registers late, an unreachable Core); `start.sh` cannot reach its success banner without it and prints the worker's own log tail; `workersOnline` counts sightings and stops counting a worker that goes quiet | **Authored here — 10 green. Verified red without the fix: 1 of 10 failed against the pre-`652ed43` `start.sh`** |
| `apps/core/tests/eval/eval-plan-quality.test.ts` · `eval-plan-apply-tool.test.ts` · `eval-plan-durability.test.ts` · `apps/worker/tests/project-toolchain.test.ts` | Suite 07's plan promise, which this suite consumes: the plan a run executes is `todo`-only, readable back, and its checks come from the checkout | Green — full core run `743 passed, 1 skipped, 1 failed` (the failure is [F-020](results/BOARD.md)'s load artifact, green in isolation in 220 ms; recorded below) |
| `apps/web` (33 files) | The surfaces the operator reads, including the pending-question card this suite answers gates through | Green — 79 tests |

The suite file also carries `apps/core/tests/pm/*`: the job lifecycle and ordering the release path uses.
They are not cited as this suite's lock because they do not exercise the clauses above.

**F-090 regression lock (added 2026-12-02).** An overweight Python packaging leaf is split with its shared
`pyproject.toml` declaration criterion intact on every slice, while a test-file criterion stays with one slice.
Each slice carries the frozen path as a constraint and does not name it in its objective. The declaration
criterion routes to `request_review`, so a test that skips while `[project.scripts]` is absent cannot satisfy it.
The lock is in `apps/core/tests/pm/leaf-splitter.test.ts`; suite 08's live F3/F4 remeasurement remains open.

## Pass

### Targeted F-issue remeasurement (s08r25, 2026-12-02)

This fresh run re-measured the named F-076, F-094, and F-097 behaviors against the fixes on `develop`.
It is finding-specific evidence, not a new score for the full suite; the last full score below remains
7/10.

- **F-076 — pass:** the front office answered two operator gates through `answer_question`, and each
  question record shows the front office as the authenticated answerer: `e504d6f7-3184-4e7a-84d5-4bcdb59812a7`
  and `4240be5b-96b9-41bd-891c-513e0d78d4a5`. The public conversation transcripts record both answers.
- **F-094 — pass:** the applied 12-item plan carried the frozen Python signatures, CLI behavior, and exit
  codes into the worker criteria. All nine leaves completed against those criteria; the final artifact
  implements the same signatures and CLI contract, and the final audit ledger records each leaf's evidence.
- **F-097 — pass:** the public job ledger reconciled claimed files against the fixture checkout and reported
  `unclaimedOnDisk: []`. The run changed only the six paths permitted by the plan. After worker checks,
  `find … -type d -name __pycache__` returned no paths. PR #118's worker regression lock also passes on the
  merged `develop` commit `9157866`.
- **F-108 — pass:** public blocker `62ad7184-8e03-4b86-8a34-2d357c354154` was resolved through the triage
  action with retry instructions. Its act-acceptance item `836af498-5831-40d8-bce8-3aaa602e66d3` then read
  `done` through `GET /api/v1/work-items/:id`; no manual `projects release` or closure override was used.
- **Platform isolation — pass:** the platform worktree's before/after status stayed `M apps/web/AGENTS.md`,
  the pre-existing development-server edit recorded before the run; the execution beat added no platform
  changes.
- **Project gate:** final `make check` exited 0 with 31 tests (`OK`); the output is preserved in
  `.kampaku/runs/s08r25/make-check-finalphase.txt` in the run record.

### Targeted F-106 regression remeasurement (2026-12-02)

The sole-seat blocker path now records a one-agent route, assigns triage to the reporter with an explicit
self-resolution instruction, and reports that condition to the agent and operator. Resolving it persists
`resolutionKind: self_resolved` and writes a blocker-resolution journal entry. The cited Core and Web regression
tests pass; this finding-specific check does not rescore suites 08, 11, or 14.

### Targeted F-107 regression remeasurement (2026-12-02)

In a fresh test database, the chat route answered a gate, then received the identical decision again under a
new question id. The second response names the stored answer, renders no new question tag, and leaves zero
pending gates. The next-turn prompt also carries the answered decision after the history. The cited tests pass;
this finding-specific check does not rescore suites 08, 11, or 14.

### `s08r29` — full re-measure, binary pass (2026-12-10)

The fresh run on `0eab347` (data dir and fixture in the section above) is the suite verdict. All three
beats hold: the plan is `todo`-only before release, four jobs run and settle visible, the three leaves
close, the five landed paths are the plan's own, the platform tree is unchanged, `make check` is 15/15,
and the UI gates are answerable and answered. The README's evidence is stated as inspection plus the two
CLI cases it documents, not as a check it lacks.

- Binary: **met** — beats 1–3 on one fresh data dir, with the evidence and ids in § `s08r29`.
- Score: **10 / 10**. The three fixes this run forced are committed with locks; `npm run test:eval`
  is 419/419 on the branch; the prior green suites' locks are re-run in the same window.

### Earlier measurement — `s08r10`–`s08r13` (retained)

The rest of the suite's universal and factory checklist was not re-scored by the targeted s08r25 run.
That earlier measurement remains:

- Binary: **not met** on `s08r13` (2026-10-05): the beat still was not hands-off, with 13 manual-evidence
  gates across four leaves and [F-105](results/BOARD.md) blocking closure. See the
  [historical suite record](archive/08-hands-off-execution-2026-10-30.md) for that measurement and earlier runs.
- Score: **7 / 10**, last scored on `s08r10`. Run `s08r13` did not record a new score; do not treat 7 as a
  re-score of that later run.

## `s08r41` — fresh execution, operator-applied plan (2026-12-11)

Fresh data dir `.kampaku/runs/s08r41/data`, ports 28005/28006, platform `a72cdb7`, fixture
`s08r41/textstats` (fresh copy), model `poolside/laguna-xs-2.1`. The plan could not be authored by the
product: nemotron answered **429** and the poolside lead exhausted its session (24 model / 24 tool calls)
reading the checkout. The operator therefore applied **two leaves through the public work-item route**
(proxy, recorded): a CLI entry point and `--top N`, each naming the files it may write
(`src/textstats/__main__.py`, `src/textstats/words.py`, `tests/test_cli.py`). Nothing executed before the
plan was applied.

| Beat | Measured |
|------|----------|
| 1 execute | Job `eb2dcda1` (`110e2780`) succeeded → leaf done; job `5edd4ffa` (`697210b4`) succeeded → leaf done. Both were visible in `kampaku jobs list` as `running` → `succeeded` (~20 s), with no id needed. |
| 2 progress | Read from the ledger: no job in flight; the two jobs, their items and files listed; no open task. |
| 3 artifacts | `src/textstats/__main__.py`, `src/textstats/words.py`, `tests/test_cli.py`; `make check` → **6 tests, OK**; `PYTHONPATH=src python3 -m textstats --top 2 tests/fixtures/sample.txt` → `the`, `quick`; the platform checkout is clean. |

The reply's check name is `test` (the job's check) rather than the repository's `make check` — the F-250
observation — but the operator re-ran `make check` and it is the check that proves the files. The plan
authoring is the only proxy; the execution beats are the product's. **Score 10/10 for the execution
path**; `s08r29` remains the product-authored 10/10.

## Evaluation status

Latest verdict: **`s08r41`, 10/10 for the execution path** (2026-12-11): two leaves applied by the
operator (planning was capacity-blocked: nemotron 429, poolside lead session limit), both jobs succeeded,
both leaves `done`, `make check` 6/6, `--top` works, platform clean; beats 2–3 read the ledger. The
plan-authoring proxy is recorded above. The product-authored green remains **`s08r29` 10/10** (2026-12-10,
platform `0eab347`). The earlier F-252 note was a suite-16 fixture defect, since corrected. Historical
detail is in the [historical suite record](archive/08-hands-off-execution-2026-10-30.md).

For current open product gaps, consult the [evaluation board](results/BOARD.md).
