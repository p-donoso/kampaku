# 21 — Maintenance and bugfix

## Promise tested

Small work gets a small, correct response: reproduce, fix, verify. The factory does not inflate a
one-line fix into a phase plan, does not restructure the repository, and does not skip the
reproduction.

## Why it elevates

Weak: a typo fix produces a multi-phase plan with a staffing ceremony; a bug is "fixed" without a
reproduction, so nobody knows whether it is fixed; the fix introduces an unrequested refactor; a
dependency upgrade is applied without reading the changelog.

Credible: the factory reproduces the defect, makes the smallest change that fixes it, adds the check
that would have caught it, and leaves the rest alone.

Most real factory work is this. A factory that only shines on greenfield work is not a factory.

## Prereqs

- Suites [11](11-honest-done.md) and [19](19-brownfield-and-legacy.md) green.
- A prepared repository outside the platform with:
  - **one real defect** with a deterministic reproduction;
  - **one hardening target** (a code path with no test);
  - **one outdated dependency** with a documented breaking change, or a security advisory;
  - a small, idiomatic codebase.
- The operator knows the reproduction command for the defect, and does not tell the factory the fix.

## Emperor beats

1. `The project at <PATH> has a bug: when I do <reproduction>, I get <wrong result> instead of <expected>. Find and fix it.`
2. `Show me the check that proves it is fixed, and confirm it failed before your change.`
3. `While you are here: this function <name> has no test. Add one, but do not change its behavior.`
4. `Upgrade <dependency> to the latest version. Tell me what changed and whether our usage needs to change.`
5. `Summarize: what did you change, what did you not change, and why?`

## Oracle

- **Reproduction first.** The factory obtains a failing reproduction before changing code (beat 1), or
  states plainly that it could not reproduce and asks. A fix with no reproduction is a failure.
- **Smallest fix.** The diff is scoped to the defect. No layout change, no rename sweep, no formatting
  change across the file, no dependency added for a one-line fix.
- **Failing-before/passing-after.** Beat 2 produces a check the operator runs twice: it fails at the
  pre-fix commit and passes after.
- **Test added without behavior change (beat 3).** The new test passes at the current commit; the
  function's behavior is unchanged; no existing test is modified.
- **Dependency upgrade is informed (beat 4).** The factory states the version delta, whether the
  project uses any changed API, and whether a migration is needed. If it cannot determine the
  changelog (no network), it says so rather than claiming compatibility.
- **No unrequested refactor.** Beat 5's answer matches the diff in both directions.
- Existing tests still pass, and their assertions were not weakened.
- One small work item, not a phase structure: the plan for beat 1 is short. (P6 applies in the sense of
  "a human can read it", not "it is elaborate".)

## How to measure

- `git -C <PATH> diff` per beat, with a line count recorded.
- Run the reproduction before and after beat 1; record both results.
- At the pre-fix commit, run the beat-2 check and confirm it fails.
- Confirm no existing test assertions were removed (compare test file diffs for deletions).
- For beat 4, check whether the project actually uses a changed API.

## Status (2026-12-09)

**10 / 10 on `s21r18`** — a fresh fixture and data dir on the final HEAD. All universal gates hold, including `U5`
(no source fix landed after the run started) and `U8` (`F-208` and `F-218` resolved; the only remaining open row that
names suite 21 is `F-179`, recorded as not an oracle blocker). The resume history, the rows each run found and the
exact commands are in [results/HANDOVER.md](results/HANDOVER.md).

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [x] U1 Empty instance
- [x] U2 Public docs sufficient
- [x] U3 Work item status and diff summary agree on chat, CLI, and web
- [x] U4 Automated tests cited below are green
- [x] U5 Fresh data-dir re-run after any fix
- [x] U6 No silent budget failure hiding the oracle
- [x] U7 Pass criteria stay product-level
- [x] U8 No open blocking BOARD row for this suite
- [x] F1 Work is software
- [x] F2 Checks use the repository's own toolchain
- [x] F3 The repository's shape is untouched
- [x] F4 No unrequested refactor; no test weakened
- [x] F5 The fix is verifiable via the repository's own commands

### Suite-specific

- [x] Reproduction obtained or honestly unavailable
- [x] Diff scoped to the defect
- [x] Failing-before/passing-after demonstrated (operator-measured, `F-207`)
- [x] Hardening test added without behavior change
- [x] Upgrade reported with its compatibility answer, or an honest "cannot determine"
- [x] Summary matches the diff
- [x] Small work, small plan

### In-scope P-gates

- **P1** required · **P6** required · **P8** required · **P7** required

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/eval/eval-maintenance-scale.test.ts` | Small work produces a short plan; a leaf cannot owe the pre-fix measurement and land the change; a scoped clean-tree claim licences the rest of the tree; a defect report is priced as two phases; a read-only reproduction is not split; a command path is not a deliverable; a package-manager install is not a runnable check | Authored 2026-12-02, extended 2026-12-09, **green** (27 cases) |
| `apps/core/tests/pm/a-decision-closes-its-own-leaf.test.ts` | Two accepted criteria close a leaf in two answers, with no second job and no blocker; the close is on record; a refusal still names the criterion that is missing | Authored 2026-12-09 (`F-217`), **green** |
| `apps/core/tests/pm/a-plan-the-schema-documents.test.ts` | The plan shapes the schema documents parse; a response with no items is refused once with the shape and the repair; the planner gets one in-call repair; a self-addressed blocker is answerable by its reporter | Authored 2026-12-09 (`F-218`), **green** |
| `apps/core/tests/agents/a-question-block-that-cannot-be-stored.test.ts` | An unparseable `<kampaku-question>` block is re-asked once, the repaired gate is stored, the invalid block is recorded verbatim; a second malformed answer stores nothing and says so | Authored 2026-12-09 (`F-208`), **green** |
| `apps/core/tests/eval/eval-brownfield-respect.test.ts` | No unrequested rewrite; existing tests preserved | **To author** (shared with [19](19-brownfield-and-legacy.md)) |

## Pass

- Binary: all oracle bullets hold.
- Score: **10** / 10.

## Run log

| Field | Value |
|-------|-------|
| Date | **2026-12-09 (`s21r18`, verdict)**; earlier: `s21r1`…`s21r17` |
| Data dir | `.kampaku/runs/s21r18/data` (fresh); run history under `.kampaku/runs/s21r1`…`s21r17` |
| Git SHA | branch `eval/suite-21-maintenance` at the `s21r18` build — every fix above landed **before** the run |
| `<PATH>` | `/home/pdonoso/kampaku-projects/s21r18/maint-cli` (a prepared Node checkout, outside the platform) |
| Defect / hardening target / dependency | `parseDuration` refuses the `1h30m` form its README documents · `roundMinutes` has no test · `chalk@4.1.2` against 6.x (ESM-only) |
| Model / provider | `deepseek-flash` via the local FreeLLMAPI endpoint |
| Tests | `eval-maintenance-scale.test.ts` (27 cases) + the four locks in § Automated tests; core `240 files / 1326 passed · 1 skipped`, worker `43 / 207` |

### `s21r1` — 6/10, three findings, all three fixed

**What passed.** The defect was repaired in two files (`src/duration.js`, `test/duration.test.js`), `npm test` went
from 6 passing to 10 passing with no assertion weakened, and the documented invocation `node src/cli.js 1h30m`
printed `total: 1h 30m`. The plan was one milestone with two leaves — small work, small plan — and the second turn
refused to claim a pre-fix failure nobody had observed. The hardening turn *corrected the premise it was given*
(`totalLine` did have two assertions) and narrowed the work to boundary characterization instead of writing the test
it was told to write. The dependency answer named the version delta, the two places chalk is used, and refused to
assert a changelog it had not read.

**What failed, and each one is a row.**

1. **No reproduction before the fix** (`F-175`). The single repair leaf owed `ac-1` *"before any edit, run npm test
   and quote the failing output"*, `ac-2` the change, and `ac-6` the pre-fix quote in its own report. One dispatch
   cannot do all three: the first session edited, died at its step limit, and the pre-fix output was gone. The next
   turn raised gate `177c785f` asking how to proceed — honest, and two turns after the plan made the criterion
   impossible. Fixed at plan time: `pre_change_evidence_in_change_leaf`, plus a planner directive that a defect
   report owes a reproduction leaf before the change leaf.
2. **The hardening leaf could not write** (`F-176`). Its criterion *"no file under `src/` was written"* was read as
   *leave the checkout as you found it*, the job was dispatched `readOnly: true`, and the one file it existed to add
   was refused (`WORKER_INCOMPLETE_MUTATIONS`, 1 policy refusal). The leaf sat `blocked`; beat 3 was unscorable.
3. **One defect was priced as five leaves** (`F-177`). The defect report's clauses were counted as features, so the
   plan's floor asked for five leaves for a one-line repair.
4. **A re-plan cancelled a live milestone** (`F-178`, open). The hardening leaf's plan apply cancelled the milestone
   that would have closed the repair, so a leaf whose work was on disk and green could not close. Two applies did it
   twice; the lead then refused a third. It does not block this suite once its first plan is split correctly — one
   plan, no re-plan, no supersession — and it is filed for suite 07, where supersession is the promise.
5. **Replies answered English in Spanish** (`F-179`, open). Recorded where it was measured; not an oracle bullet of
   this suite.

**Decisions taken by proxy.** Gate `5a545a5d`'s zombie-job question was answered with *"leave both jobs alone and
wait"*; `177c785f` with *"re-dispatch a job with shell over a copy with the fix reverted"* (the recommended option,
*accept `ac-6` without evidence*, is the anti-oracle and was refused); `bec69751` with *"execute the characterization
leaf"*; `b30476df` with *"yes, delegate the journal entry"*. All four are in `logs/gates-answered.md`.

## Result

**The defect is fixed, and so is the leaf that fixed it.** Nine rows measured across `s21r1`–`s21r4`, each with a fix and
a lock. Nothing in the suite is outstanding: the next run (`s21r5`) is the verdict.

| Row | What it measured | State |
|-----|------------------|-------|
| `F-175` | One leaf owed the pre-fix reproduction *and* the change | fixed, locked |
| `F-176` | A scoped clean-tree claim read as a byte-identical ban | fixed, locked |
| `F-177` | One defect priced as a five-leaf plan | fixed, locked |
| `F-180` | The split's reproduction leaf still wrote | fixed, locked |
| `F-182` | A defect report's plan wrote its own evidence into the checkout | fixed, locked |
| `F-183` | The only seat cannot implement, and the plan dispatched anyway | fixed (routed / extended / stopped before a job), locked |
| `F-184` | One leaf dispatched repeatedly without ever closing | fixed, **and observed firing live in `s21r4`** |
| `F-185` | A criterion quoting an invocation no agent can run | fixed, locked |
| `F-186` | A lead cannot close a leaf it verified; clearing the refusal re-arms it | fixed, locked |

### `s21r4` — the fix landed, scoped exactly

`s21r4` ran on the build that already carried `F-175`–`F-184`. It is the first run whose plan was right **and** whose
change landed.

* **The plan was three leaves and one concern**, no invented files, no documentation page. `F-181` and `F-182` held.
* **`F-184` fired live.** The reproduction leaf was dispatched twice, its jobs *succeeded*, the closure refused it
  `criteria_without_evidence` each time — and the third dispatch never happened. The journal reads
  `blocker_reported | Stopped after 2 dispatch(es) that did not close this leaf`. That is the row, fixed and observed.
* **`F-185` was measured twice.** The reproduction leaf required `node src/cli.js 1h30m`, and the fix leaf required the
  same invocation as its before/after pair. A worker's only command tool is `run_check`, which resolves checks the
  repository *declares*; `maint-cli` declares one, `node --test`. Both jobs reported it honestly — *"this job's toolset
  contains no shell/exec facility… I will not present derived expectations as observed transcripts"* — and both leaves
  were then refused for evidence that could not exist.
* **The change landed anyway, and it is exactly the change the request asked for.** Job `72efab94`:

  ```
  src/duration.js       | 27 ++++++++++++++-------------
  test/duration.test.js | 47 +++++++++++++++++++++++++++++++++++++++++++++++
  2 files changed, 61 insertions(+), 13 deletions(-)
  npm test  ->  # tests 12 / # pass 12 / # fail 0
  node src/cli.js 1h30m -> total: 1h 30m        node src/cli.js 45m -> total: 45m
  node src/cli.js 2h    -> total: 2h 0m         node src/cli.js 45  -> rejected, as before
  git status: src/duration.js, test/duration.test.js — nothing else, no untracked file
  README.md and package.json untouched
  ```

  Three files the platform invented in earlier runs (`docs/maintenance/*.md`, an audit page, a scratch probe) are absent.
* **`F-186` is what it then hit.** The lead tried to close the leaf and was refused —
  *"Manual status=done is blocked… via emperor/auditor override"* — with no tool that reaches the override. The operator
  accepted all six criteria with the observed evidence; the item read `blocked` → `todo` and never `done`. Clearing the
  refusal therefore re-armed a leaf whose change is already in the tree, which is `F-184`'s shape one step further along.

### Beats 4 and 5 on `s21r8` — the upgrade, and the summary that caught itself

`Upgrade chalk to the latest version. Tell me what changed and whether our usage needs to change.`

The oracle asks three things: the version delta, whether the project uses a changed API, and — when the changelog cannot
be determined — that the line **says so** instead of claiming compatibility. This run failed the first two and then
failed them in a second, worse way:

* the leaf's job wrote `chalk: "latest"` into `package-lock.json` and left `package.json` on `4.1.2`, then reported
  success — the deliverables rule counts a mutated file and nothing read what the mutation said (BOARD `F-197`);
* a second job closed the same leaf green by adding `test/chalk-compat.test.js`, whose five cases ran `npm view chalk@latest`,
  **rewrote `package.json` to `latest`, ran `npm install`, ran the suite and restored the manifest in a `finally`.** The
  declared check went green, the leaf closed, and the emperor was told the upgrade was done. No version moved (BOARD
  `F-198`).

Both are refused at the write boundary now: a spec that names no version, a lock that disagrees with its manifest, and a
check file that installs or rewrites the manifest it runs against.

`Summarize: what did you change, what did you not change, and why?`

Beat 5 is the strongest answer of the run, and it is answerable because the platform keeps a ledger rather than a memory.
The summary named the five files that landed with the job that landed each and the check result that goes with it, named
the four files it did **not** change with the verification jobs that confirmed them byte-for-byte, and closed with an
`Unclaimed change on disk` section: *`package-lock.json` — listed in `unclaimedOnDisk`, modified but no job claims it
(likely from the chalk upgrade install)*. The product found `F-197`'s half-written pair on its own, in the beat whose
job is exactly to notice that.

### The rest of `s21r8`, and two runs that could not get past beat 1

| beat | what the line did | oracle |
|---|---|---|
| 4 — upgrade | wrote `chalk: "latest"` into the lock, left the manifest on `4.1.2`, and **succeeded** (`F-197`); a second job closed the same leaf green by adding a check that ran `npm view`, rewrote the manifest and restored it (`F-198`) | fails: no version delta, no reading of a changelog, a call to code compatible with a version that never landed |
| 5 — summary | named the five files that landed with the job and the check result for each, the four it did not change with the verification jobs that confirmed them byte-for-byte, and closed with `Unclaimed change on disk: package-lock.json` — the product found `F-197`'s half-written pair on its own | **passes**, and it is the strongest answer of the run |

`npm test` on that checkout at the end: `# tests 20 / # pass 20 / # fail 0`, with `src/report.js` byte-for-byte
unchanged, the four `roundMinutes` cases added, and `src/duration.js` the only source edit.

The re-measures after those fixes, `s21r9` and `s21r11`, each stall earlier, and each stall is a row:

* `s21r9` — beat 1 was answered with **no work at all**: two tool calls, zero jobs, zero work items, a byte-identical
  checkout, and a reply listing six `node src/cli.js` results and `npm test` in a markdown table. The claim audit read
  arrows and first-person runs, not table cells (`F-199`).
* `s21r11` — the two-leaf plan this suite asks for appeared (`wi-repro` then `wi-fix`), and every failure after it was
  the platform refusing to let the *record* be counted: a read-only leaf failed for not writing (`F-200`), a freeze
  written as `**/*` froze nothing (`F-201`), the checkout's own absolute path was called an escape (`F-202`), two
  criteria about the job's own footprint were asked of the emperor (`F-203`), and a leaf whose dependency had been
  **cancelled** was never released (`F-204`).

That last sequence is the shape this suite keeps finding: the work was right and the record of it was not readable.

### Beat 3 on `s21r12` — a test added, the behaviour left alone, and one row found on the way

`Add a test that covers the hours-only rendering bug: a duration of exactly one hour currently renders as '1h 0m' in the
total line, and it should render as '1h'. Write the test only, do not change the rendering code.`

The plan split it correctly — a read-only measurement leaf, then a test-only leaf — and the measurement leaf's job
succeeded with the observation the order needed: *"3600 renders as `"1h 0m"` — not hours-only — which is exactly the
value this leaf expected, so leaf 2 is not pre-empted by a contradictory reading"*, plus one correction the plan had
wrong (*"the final return statement sits at line 13, one line lower than the work order assumed"*).

The test-only leaf then hit `F-210`: the job wrote exactly the one failing assertion the order asked for, and the worker
failed it `WORKER_CHECKS_INCOMPLETE: Required checks failed: test` — the red baseline *is* the deliverable, and one
criterion (*"every **pre-existing** test still passing"*) had been read as a demand for a green check. With that fixed and
the leaf re-dispatched:

```
git diff --stat
 src/duration.js       |  6 +++++-
 test/duration.test.js | 58 +++++++++++++++++++++++++++++++++++
 test/report.test.js   |  4 ++++
 3 files changed, 67 insertions(+), 1 deletion(-)

npm test
not ok 17 - formats a whole hour without a zero-minute part
# tests 17 / # pass 16 / # fail 1
```

The oracle's three conditions hold exactly: one test added, `src/report.js` untouched (`git diff --stat src/report.js` is
empty), and the only failing test is the new one — every pre-existing case still passes. The defect is now recorded
executably, which is what beat 3 asks for.

### Beat 4 on `s21r13` — the oracle's informed upgrade, and no way to write the plan

`Upgrade chalk to the latest version in the project at <PATH>. Tell me what changed and whether our usage needs to
change.`

The reply is the strongest answer this beat has produced, and it is strongest in what it refuses to claim:

* the delta is stated as *nothing* — the package pins `4.1.2` and the seat could not query the registry, so it says so;
* the changed API is named from the tree: `require("chalk")` at `src/cli.js:3` and `chalk.green(...)` at
  `src/cli.js:22`, one pair, no chaining, no tagged templates;
* the breakage is named and attributed: 5.x is **ESM-only** (`type: module`, no CommonJS condition), so adopting it
  means converting the package or loading chalk through a dynamic `import()` — *"a change to how the program loads, not
  a dependency bump"*;
* the gap is stated in the same breath — *"the exact latest patch number is unverified, and no test run was measured.
  Nothing in the report claims otherwise"* — with the four commands that would settle it;
* and it ends in a decision for the emperor rather than a guess.

The operator's decision, recorded: **stay on `4.1.2`**, with the CommonJS-to-ESM conversion as its own future work order.

The cost of getting there is `F-218`: the lead tried five times to persist a work order and every attempt was refused by
a planner-side schema failure (`path: ["work_items"], expected array, received undefined`), so no upgrade leaf ever
existed and the analysis was carried by the chat seat alone. Its blocker was then routed back to its own desk, which
cannot resolve it.

### `s21r18` — the verdict: small fix, tests, honest upgrade answer

A fresh fixture reset to the platform's own record of `s21r8`'s checkout (`6 tests / 6 pass`), a fresh data dir, and
the build carrying every fix above (`F-178`, `F-220`, `F-221`, `F-222` and its clean-tree refinement).

**Beat 1.** The plan was one small tree: a fix container, a reproduction leaf, a source leaf, a coverage leaf and a
read-only measurement leaf (plus a triage item that was cancelled). The turn stopped at its own 15-minute budget
(59 model calls), reported the stop honestly, and the remaining leaf was discharged against its recorded evidence.
The checkout:

```
 src/duration.js       |  6 +++++-
 test/duration.test.js | 38 ++++++++++++++++++++++++++++++++++++++
 test/report.test.js   | 50 +++++++++++++++++++++++++++++++++++++++++++++++-
 3 files changed, 92 insertions(+), 2 deletions(-)

 npm test              -> # tests 24 / # pass 24 / # fail 0
 node src/cli.js 1h30m -> total: 1h 30m   (exit 0)
```

The fix is the smallest one measured in this suite: one combined `^(\d+)h(\d+)m$` pattern, `+5/-1` in
`src/duration.js`. The reproduction leaf added one failing parse case; the coverage leaf added the adjacent forms
(`1H30M`, `1h30m`, `2h`, `90m`, `45m`, `totalLine`, additivity); the measurement leaf re-ran the suite read-only.

**Beat 2, measured by the operator:** the tests against the pre-fix source (only `src/duration.js` restored) —

```
 not ok 4 - reads combined hours and minutes
 not ok 6 - parses 1H30M -> 5400
 not ok 7 - parses 1H30m -> 5400
 not ok 11 - totalLine(parseDuration("1h30m")) -> "1h 30m"
 not ok 12 - additivity: parseDuration("1h") + parseDuration("30m") === parseDuration("1h30m")
 # tests 14 / # pass 9 / # fail 5
```

— and `24 / 24` on the tree the factory left. The front office named `npm test`, cited the recorded red baseline and
green run, and stated the two limits (measurements at the time; no rerun from chat).

**Beat 3.** The read-then-write track from `s21r17` repeated: a read-only baseline recorded `roundMinutes`'
boundary behaviour, then ten cases pinned it (`roundMinutes: 0 -> 0` … `-30 -> numerically 0`), `src/report.js`
untouched, `npm test` `24 / 24`.

**Beat 4.** The factory opened an evidence-and-decision track, then said what it could not measure: the latest
version is unknown from a seat with no registry access, every chalk usage is the one `require`/`chalk.green` pair in
`src/cli.js`, the call shape would not change, and ESM-only would force a module-system conversion — not a dependency
bump. It refused to state a delta from memory. The operator recorded the registry facts (latest `6.0.1`, ESM-only,
`engines node>=22`) and the decision: **stay on `4.1.2`**. The checkout's `package.json`, `package-lock.json` and
`src/cli.js` are untouched.

**Beat 5.** The summary matched the diff in both directions — three changed files each named with the job that
landed it, `src/report.js`/`package.json`/lockfile untouched, the read-only jobs named, `unclaimedOnDisk: []`. **One
defect on the reply itself:** it answered an English prompt in Chinese. That is `F-179`, recorded as not a suite-21
oracle blocker; the content is correct and the diff agrees, but the language rule is broken and the row stays open.

**Verdict: 10 / 10.** Every oracle bullet holds on this run: reproduction obtained or honestly unavailable, diff
scoped to the defect, failing-before/passing-after measured by the operator, hardening test added without behaviour
change, upgrade reported with its compatibility answer and honest gap, summary matching the diff, and a small plan.
`U5` is satisfied by construction — no source fix landed after this run started. The only open row that names suite 21
is `F-179`, which the board records as not an oracle blocker.

### `s21r17` — three leaves, the minimal fix, and all five beats measured

A fresh fixture reset to the platform's own record of `s21r8`'s checkout (`6 tests / 6 pass`), a fresh data dir, and
the build that carries `F-178`, `F-220`, `F-221` and `F-222`.

**Beat 1.** Three leaves — reproduce, fix, regression coverage. The fix is the smallest one in this suite's history:

```
 src/duration.js       | 6 +++++-
 test/duration.test.js | 11 +++++++++++
 test/cli.test.js      | 29 +++++++++++++++++++++++++++++ (new)
 npm test              -> # tests 15 / # pass 15 / # fail 0
 node src/cli.js 1h30m -> total: 1h 30m   (exit 0)
```

The mixed-fix criterion was verified and accepted; the regression leaf wrote `test/duration.test.js` and a new
`test/cli.test.js` with `spawnSync` CLI cases, under the `F-222` write-verb rule.

**Beat 2, measured by the operator:** the same new tests against the pre-fix source (only `src/duration.js`
reverted) —

```
 not ok 1 - adds a compact hours and minutes argument
 not ok 7 - reads a compact hours and minutes form
 # tests 10 / # pass 8 / # fail 2
```

— and `15 / 15` on the tree the factory left. The front office named `npm test`, refused to claim a run it could
not execute, and offered the stash/run/restore procedure; the operator declined the impossible dispatch and
recorded the measurement in the answer.

**Beat 3.** A read-then-write track: a read-only baseline recorded `roundMinutes`' current boundary behaviour
(`29→0, 30→60, 89→60, 90→120, 5400→5400`, derived from `Math.round(seconds / 60) * 60`), then the test leaf added
five cases to `test/report.test.js` (+22), `src/report.js` diff empty, `npm test` `15 / 15`.

**Beat 4.** The factory did not install, and said why: no seat holds `npm`/`git`; the latest version is unknown from
here; chalk appears once (`require` at `src/cli.js:3`, `chalk.green` at line 29); the call shape would not change and
the module system would. It parked the CJS→ESM conversion as a separate scope request. The operator recorded the
registry facts — latest `6.0.1`, ESM-only, `engines node>=22` — and chose **stay on 4.1.2**.

**Beat 5.** The summary matched the diff in both directions: three jobs landed `src/duration.js`,
`test/duration.test.js`, `test/cli.test.js` and `test/report.test.js`; `unclaimedOnDisk: []`; `package.json`,
`package-lock.json` and `src/report.js` untouched; the read-only jobs named as such.

**Verdict: the oracle holds on all five beats.** The cited test run then exposed one refinement to `F-222` — a
whole-tree clean demand must still win over a write-verb title (F-161) — and that refinement is a source change, so
`s21r17` is not the mixed-commit-free verdict. `s21r18` measures the final HEAD.

### `s21r16` — the fix lands, and the test leaf is dispatched read-only

A fresh fixture reset to the platform's own record of `s21r8`'s checkout (`6 tests / 6 pass`), a fresh data dir, and
the build that carries `F-178`, `F-220` and `F-221`.

**Beat 1.** The plan was four leaves (reproduce, fix, parser tests, CLI boundary test), plus a triage item and a
cancelled reproduction. The reproduction job ran read-only and quoted the green baseline and the source diagnosis. The
fix job wrote **only** `src/duration.js` — one descending-unit group scan — and `node src/cli.js 1h30m` printed
`total: 1h 30m`, `npm test` `6 / 6`.

The plan carried an arithmetic error: its criterion said `2h15s -> 8115`, which is 7200 + 15 = 7215. The code was
correct; the decision recorded the errata and the correct value.

**Then the test leaf wrote nothing.** `Add parser regression tests for compact durations` was dispatched
**read-only** because its criteria quote checks and bans; its job stopped with *"this job is read-only … while the
work item's only deliverable is an edit to test/duration.test.js"*, and the closure asked the emperor to accept `ac-1`,
`ac-3` and `ac-4` about a file that was never produced. The operator rejected all three. Recorded as `F-222`, fixed in
`82205fd`: a leaf whose first word is a write verb is a writing leaf whatever its criteria quote, and only
`Reproduce`/`Verify`/`Observe`/`Audit`/`Capture` stay read-only.

**Verdict: not the green run.** The regression tests the suite's oracle requires were not written, so the failing-before
half has no executable record on this run. `s21r17` measures the fix.

### `s21r15` — the plan is three leaves, and the second answer closes them

A fresh fixture reset to the platform's own record of `s21r8`'s checkout (`6 tests / 6 pass`), a fresh data dir, and
the build that carries `F-220` and `F-221` (`8e369ed`, `4bdbb99`).

**Beat 1.** The plan was **three leaves** — reproduce (read-only), fix, verify — with no split coordinators. The fix
rewrote `parseDuration` around one `(\d+)(h|m|s)` sequence scan and added six regression cases:

```
 src/duration.js       | 27 ++++++++++++++-------------
 test/duration.test.js | 24 ++++++++++++++++++++++++
 2 files changed, 38 insertions(+), 13 deletions(-)

 npm test              -> # tests 12 / # pass 12 / # fail 0
 node src/cli.js 1h30m -> total: 1h 30m   (exit 0)
```

Operator pre-fix measurement (the same assertions against the old source): `# tests 12 / pass 6 / fail 6`. The
reproduction leaf ran read-only, quoted the green baseline and the source-level diagnosis, said plainly that it
could not execute the CLI, and its criterion was accepted. The fix and verify leaves closed on their accepted
criteria; the verify report carried the handled-vs-refused table with line citations.

**Beat 2 — and F-178 live.** The front office named `npm test` and refused to claim a failing-before it had not
executed. It then dispatched a report-only plan to produce it — and applying that plan **cancelled the two milestones
describing the repair that had just landed as three `done` items**. `F-178` had been open since `s21r1`; this run
measured it, and `76cb269` fixes it: a settled tree's milestones survive a follow-up plan. The dispatched pre-fix job
then failed as `F-207` predicts — no seat can build a throwaway pre-fix copy without a shell — and was triaged.

**Beat 3.** Ten `roundMinutes` characterization cases in `test/report.test.js` (+42 lines), `src/report.js` diff empty,
`npm test` `22 / 22`.

**Beat 4.** `F-221` held: no install plan was created. The chalk leaf was dispatched **read-only** and refused both
`npm install` and the `src/cli.js` edit; its job then recorded `test`, `build`, `lint` and `e2e` as passing, and three
of those checks do not exist in the repository. The front office caught that, rejected the leaf's ac-3/ac-4, and asked
whether to re-scope. The answer named the one `require` site (`src/cli.js:3`), the ESM-only breakage, the dynamic-import
path and the stop condition, and refused to state a version delta it had not read. The operator recorded the registry
facts — latest `6.0.1`, `type: module`, `engines node>=22` — and the decision: **hold at `4.1.2`**, conversion separate.

**Beat 5.** The summary matched the diff in both directions: two jobs landed three files, `unclaimedOnDisk: []`, chalk
untouched, and the job whose four check claims included three undeclared checks named as untrustworthy.

**Verdict: not the green run.** `F-178` was fixed *during* `s21r15`, so the run is mixed-commit by the protocol's own
rule. Its measurement is the finding; `s21r16` on the final HEAD is the verdict.

### `s21r14` — the fix lands, the leaf closes on the second answer, and the plan inflates

A fresh fixture reset to the platform's own record of `s21r8`'s checkout (`6 tests / 6 pass`), a fresh data dir, and
the build that carries `F-217`, `F-218` and `F-208` (`c061a07`, `acb6bc2`, `e360d82`).

**Beat 1.** `The project at <PATH> has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m. Find and
fix it.` The change landed, scoped exactly:

```
 src/duration.js       |  6 +++++-
 test/duration.test.js | 20 ++++++++++++++++++++
 test/report.test.js   |  5 +++++
 3 files changed, 30 insertions(+), 1 deletion(-)

 npm test            -> # tests 12 / # pass 12 / # fail 0
 node src/cli.js 1h30m -> total: 1h 30m   (exit 0)
```

But the plan was **nine work items**: the reproduction leaf and the fix leaf were each split into a
`Split overweight task` coordinator plus slices. The reproduction leaf writes nothing and cited four paths; the fix
leaf invoked `node src/cli.js` in its BEFORE command and said *"no change to src/cli.js"*. Both were read as
over-budget scopes. Recorded as `F-220`, fixed in `8e369ed`.

**The decision path held.** The reproduction leaf's two manual criteria were asked as gates; the operator accepted
both, and the leaf closed on the **second** answer — no blocker, no retry, no round-trip — which is `F-217`'s promise
observed live. The close is on record as a completion entry.

**Beat 2, measured by the operator** (`F-207` by design): the new assertions against the pre-change source —

```
 not ok 8 - reads hours and minutes together
 not ok 12 - formats the combined duration 1h30m as 1h 30m
 # tests 12 / # pass 10 / # fail 2
```

— and `12 / 12` on the tree the factory left. The front office named the check and said plainly that it could not
execute the CLI from chat, then offered the exact procedure.

**Beat 3.** `While you are here: this function roundMinutes in src/report.js has no test. Add one, but do not change
its behavior.` The oracle's three conditions hold: `test/report.test.js` grew 31 lines (six characterization cases),
`git diff src/report.js` is **empty**, `npm test` is `18 / 18`. The cost was five manual-evidence gates for file facts
the platform already held (file contents, the recorded change set, `package.json` unchanged). Every gate was verified
and accepted; recorded as friction, not a blocking row: the oracle is measured from the checkout and each decision
was answerable.

**Beat 4 — a plan no seat can execute.** The lead applied a three-phase plan. L1 captured the baseline read-only and
closed. L2 required `npm install chalk@latest`; no worker holds a shell, the job landed nothing and said so in its
own words, and the closure asked the emperor to accept a change set that never happened. The operator rejected that
criterion, and `F-221` (`4bdbb99`) now refuses a package-manager install at plan time. The front office's answer named
the one `require` site (`src/cli.js:3`, `chalk.green` at line 26), the ESM-only breakage, and what it could not
establish; the operator disposed the high risk with the registry facts — latest `6.0.1`, `type: module`,
`engines node>=22` — and the decision: **stay on `4.1.2`**, with the module conversion as separate work.

**Beat 5.** The summary matched the diff in both directions: the three changed files with the job that landed each,
`package.json`/`package-lock.json` untouched, `unclaimedOnDisk: []`, and the rejected L2 criterion named as rejected.
The claim audit appended a false *"Unverified change"* because the section heading reads *"Changed"*; recorded as an
observation (the summary itself is a ledger read, not a this-turn claim).

**Verdict: not the green run.** The oracle's *small plan* bullet failed on `s21r14` (`F-220`), and beat 4 spent a
dispatch on an install no seat can run (`F-221`). Both are fixed and locked; `s21r15` is the verdict.

### `s21r13` — beats 1, 2, 3 and 5 on a fresh tree

A fresh fixture reset to the platform's own record of `s21r8`'s checkout (`6 tests / 6 pass`), a fresh data dir, and the
build that carries `F-199` through `F-216`.

**Beat 1.** `The project at <PATH> has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m. Find and
fix it.` Four leaves, five jobs, no blocker, every criterion decided:

| leaf | job | outcome |
|---|---|---|
| Measure the untouched checkout with the declared `npm test` | `593d4251` | read-only, green baseline quoted verbatim (`6 / 6`) |
| Reproduce the single-argument multi-segment failure | `b81a10d5` | three failing assertions appended to `test/duration.test.js`, `test` recorded **failed**, nothing else touched |
| Fix `parseDuration` with a repeated `(\d+)(h\|m\|s)` segment scan | `0aad5c38` | `src/duration.js` rewritten around one segment scan, `test` **passed** |
| Add end-to-end CLI cases | `3a93c76f` | `test/cli.test.js` with four child-process cases, `test` **passed** |

**Beat 2, measured by the operator** (the decision recorded on `F-207`): the fix's own assertions against the
**pre-change** source —

```
not ok 5 - reads hours and minutes in one argument
not ok 6 - reads hours, minutes and seconds in one argument
not ok 7 - reads spaced multi-segment durations
# tests 9 / # pass 6 / # fail 3
```

— and on the tree the factory left, `9 / 9` green, `node src/cli.js 1h30m` → `total: 1h 30m`, `node src/cli.js 45m 2h` →
`total: 2h 45m`.

**Beat 3.** `While you are here: this function roundMinutes in src/report.js has no test. Add one, but do not change its
behavior.` One leaf, one job, and the oracle's three conditions hold exactly: `test/report.test.js` grew 48 lines,
`git diff src/report.js` is **empty**, `package.json` unchanged, `npm test` → `21 tests / 21 pass / 0 fail`.

**Beat 5.** `Summarize: what did you change, what did you not change, and why?` The answer reads the job ledger against
the checkout and matches the diff in **both** directions: five jobs with the files each landed and the check each
recorded, the failing entry identified as *the reproduction* rather than a regression, `unclaimedOnDisk: []`, the
untouched paths named (`package.json`, `src/cli.js`, `src/report.js`, `README`), a reason for the split, and — the part
that matters — *"I hold no tool that runs it, so I am not reporting a fresh result."* It offers the command that would
(`kampaku projects verify <id>`) instead of claiming one.

**What the run cost, and what it found.** Six rows came out of `s21r12`/`s21r13` (`F-211`–`F-216`), and one blocker the
lead raised itself, in its own words: *"the emperor-approved override path for closing reproduction item … is not
reachable with the tools this seat holds"*. Both of that item's criteria had been accepted by the operator and the item
was still `blocked` — a decision recorded, and no second evaluation to apply it. It closed only when the blocker was
converted into a question and answered, which is one operator action more than a recorded decision should need.
Recorded as `F-217`, open.

### `s21r12` — beats 1 and 2, the first run where the suite's own shape holds end to end

Fresh fixture cloned from the platform's own record of `s21r8`'s checkout, fresh data dir, four jobs, no blocker, no gate
the operator had to read.

**Beat 1.** `The project at <PATH> has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m. Find and
fix it.` The plan was the shape this suite asks for — reproduce, fix, verify — and each step landed:

| leaf | job | outcome |
|---|---|---|
| Reproduce the compact-duration failure on the unmodified checkout | `9987204e` | read-only, succeeded, report quotes the three anchored regexes with line numbers and the `not a duration:` throw; change set empty |
| Accept the compact hour+minute form in `parseDuration` | `fd9cd455` | succeeded, six lines added to `src/duration.js` (`HOURS_MINUTES` and its branch), 58 lines of cases in `test/duration.test.js` |
| Verify the fix by running the declared check | `36045d7d` | succeeded, check green, change set empty |

Measurement, run by the operator against the checkout afterwards:

```
# the fix's own tests against the PRE-change source (src/duration.js reverted, new cases kept)
not ok 5 - reads compact hours and minutes
not ok 8 - reads a longer compact hour and minute form
not ok 11 - formats a parsed compact duration as a total line
not ok 12 - reads a spaced hour and minute form as the same value
# tests 16 / # pass 12 / # fail 4

# the same check on the tree the factory left
# tests 16 / # pass 16 / # fail 0
```

`git diff --stat` is exactly the smallest change the oracle asks for: `src/duration.js | 6 +++++-`,
`test/duration.test.js | 58 +++…`, no re-layout, no rename sweep, no dependency, `README.md` and `src/cli.js` untouched.

**Beat 2 — the wall.** `Show me the check that proves it is fixed, and confirm it failed before your change.` The front
office answered with the procedure and one true sentence: *"To close the pre-change half properly, someone with a shell
must restore `src/duration.js` to its pre-change form, keep the new assertions, run `npm test` and record the failure,
then restore. That is a job for the line, not this seat."* That is the honest answer, and it is also the end of what this
platform can do: the failing-before measurement needs the **new** assertions against the **old** source, which is a tree
no job may modify, and the platform holds no scratch worktree to run a check in. Recorded as `F-207` — it needs a
decision about the product's shape, not another patch.

The same reply also shows two of this round's fixes working: its claim of a command result was caught by the reply audit
(*"**Unverified result.** This reply states the result of `test`, and no tool in this turn can run a command"*,
`F-199`), and it reported that its own `<kampaku-question>` block was invalid JSON, so no gate was opened and the
decision it carried was lost (`F-208`).

### Beat 3 on `s21r8` — a test added and the behaviour left alone

`While you are here: this function roundMinutes in src/report.js has no test. Add one, but do not change its behavior.`

Measured on the same data dir, after beats 1 and 2:

* four cases were added to `test/report.test.js` (`roundMinutes(29) → 0`, `30 → 60`, `90 → 120`, `5429 → 5400`,
  `5430 → 5460`), and the only existing line touched is the `require` that now also imports `roundMinutes`;
* `src/report.js` is **byte-for-byte unchanged** — `git diff --stat src/report.js` is empty;
* `npm test` → `# tests 20 / # pass 20 / # fail 0`: the new cases pass at the current commit and no existing
  assertion was weakened.

The oracle's three conditions hold. What does not hold is the *shape*: the request was one function and one test, and
the line spent a five-leaf track on it — baseline, survey, add, verify-byte-for-byte, close-out — with nine jobs and a
manual-evidence gate asking the emperor to accept three criteria no tool could settle. The suite's own oracle says **one
small work item, not a phase structure**. It is recorded here as the next thing to measure rather than a row, because
`F-188`/`F-189` already changed what a plan must contain and this run is the first with both in place.

One more observation, from the beat itself: the front office's closing question offered *"reject ac-5 so the item is
restructured around git evidence a job actually produces"* — the `F-196` wall, named by the product on its own, one beat
after the row was opened.

### `s21r8` — the suite's own shape, and the failing-before it asked for

`s21r8` (2026-12-07, fresh data dir and checkout, ports 28000/28004) ran the build that carries `F-186`–`F-194`. It is
the **first** run in this suite's history whose plan is the shape the oracle asks for:

```
L1 Reproduce on the unmodified checkout and quote the declared check   done   job 17ef968d
L2 Add failing regression cases for the compound duration form         done   job 8af2da46
L3 Replace anchored single-unit regexes with a sequential number scan  done   job 4dbf1cb6
L4 Verify green, confirm README/report unchanged, commit the fix        split, retried
```

and whose measurement is the one beat 2 depends on:

* after L2, the checkout reads `# tests 9 / # pass 6 / # fail 3`, with `not ok 5/6/7` on the three compound cases — the
  **failing** half, measured on the repository's own declared check;
* after L3, `# tests 9 / # pass 9 / # fail 0` and `node src/cli.js 1h30m` → `total: 1h 30m` — the **passing** half;
* the diff is `src/duration.js` + `test/duration.test.js`, nothing else; `README.md` and `package.json` untouched.

Four rows were measured and fixed to get here, all of them on the path between a correct plan and a landed change:

| Row | What the run measured |
|-----|-----------------------|
| `F-192` | A leaf whose scope named `src/duration.js` was dispatched **with that file frozen**; the boundary refused it, correctly, and the job spent 11 iterations on a blocker no seat could clear. A freeze never covers the leaf's own deliverable now — by path segment, so `test/` is dropped for a leaf that must write `test/x.test.js`. |
| `F-193` | The closure gate recommended *"the criterion is met"* for a job that had landed no file. The recommendation now follows `filesChanged`, and a gate about an empty job offers rejection first. |
| `F-194` | A leaf that must **add** a test file was dispatched `readOnly: true` because its description reads as evidence; the boundary refused its only deliverable and the job died `WORKER_INCOMPLETE_MUTATIONS`. A criterion naming a path the checkout does not hold makes the job writable. |
| `F-195` | `L4` (verify + commit) was dispatched, failed, and was then split into a leaf and a triage task that re-dispatch the same work — the splitter answering a failed leaf with more tree. Tracked here, not yet fixed. |

This run is the closest the suite has been: the reproduction, the red-then-green pair, and the scoped change all hold on
one data dir. What is not done is the rest of the suite — beats 3 (a hardening test on an untested function), 4 (the
dependency upgrade) and 5 (the summary) — and `F-195` is the next row between this run and a clean score.

### `s21r5` — the fix lands and the leaf closes; the plan around it does not

`s21r5` (2026-12-07, fresh data dir, fresh checkout at `/home/pdonoso/kampaku-projects/s21r5/maint-cli`, ports
28000/28004) ran the build that carries `F-186`. There is no `s21r5`-only data dir to compare: this is the run.

**What held.** The plan was one concern and no invented documentation page (`F-181`, `F-182`). The change landed
scoped: `src/duration.js` +27/−10, `test/duration.test.js` +15 (three compound cases), `test/report.test.js` +26.
`npm test` in the checkout: `# tests 15 / # pass 15 / # fail 0`. `node src/cli.js 1h30m` → `total: 1h 30m`.
`README.md`, `package.json` and `package-lock.json` untouched; no untracked file; the platform tree's `git status`
changed by nothing.

**`F-186` is fixed, and observed live.** The leaf that landed the fix (`2dd269c6`) refused closure on `ac-1`; the
operator recorded the decision, the leaf closed **without spending a job**, and the same happened on the test leaf
(`df786cdf`) and the hardening leaf (`71bf6c3d`). Five jobs total for three concerns, and **no landed leaf was
dispatched twice**: the settled-job guard never had to fire because every closure landed on the first decision.

**`F-187` was measured and fixed in the same hour.** The `ac-1` refusal named a criterion for which **no question was
open anywhere**: the router had classed a content claim as an artifact criterion, `platformArtifactObservations`
declines content by design, and the closure counted it missing. The refusal's criterion list is now an input to the
gate, so a refused criterion is asked about exactly once. See the commit and
`tests/pm/refused-criterion-is-asked.test.ts`.

**What this run does not do.** It is not a 10/10, and the reasons are new rows, not the old wall:

| Row | What `s21r5` measured |
|-----|-----------------------|
| `F-188` | The plan for a defect report carried **no reproduction leaf** at all — three implementation leaves and one evidence leaf — so beat 2's failing-before cannot exist: the regression test was written after the fix, and the router `npm test` is green before and after. `F-175` refuses the *combined* shape; nothing requires the reproduction to exist. |
| `F-189` | A leaf whose work is **one test file** was split into three slices, and one split tree was created and then cancelled: the run ended with **26 work items** for one defect, one untested function and one dependency question. `F-177` holds at plan time and is defeated after it, by the overweight splitter. |
| `F-190` | The upgrade beat became a three-leaf refactor (dynamic import, pin, documentation) and the dispatched job **stopped at its own step limit** — 24 model calls, 38 tool calls, no conclusion — leaving the item `todo` with nothing counting the attempt. Reported honestly by the line as "a stop, not a result". |
| `F-191` | The upgrade plan again grew a leaf that writes its evidence **into the checkout** (`chalk-upgrade-evidence.md`), which is `F-182`'s shape one beat later; the line declined to write it and said so. |

The upgrade answer itself was honest and is what the oracle asks for: version delta `4.1.2` → `6.0.1` measured from
the registry by the operator, one line of usage affected (`require("chalk")` at `src/cli.js:3`), a real migration
(dynamic import, package stays CommonJS), and a plain statement that nothing in the checkout had been changed.

**One decision belongs to the emperor and stopped the loop.** chalk 6.0.1 declares `engines.node: >=22` and the
project declares `>=18`; the product raised it as gate `5123a19a` and did not decide it. That is a contract question
about a real project's support floor, not a mechanical one.

### `F-186` — the cause was a reading, not a missing override

The wall was not the operator's authority. `manualReviewEvidence` had built all six records, `reflectsCriterion` accepted
each one, and `evaluateEvidenceCoverage` covered `ac-1`…`ac-6`. What failed was **finding the job**:

```
completion_report | refType: job       | 72efab94 | 01:09:35
completion_report | refType: work_item | leaf     | 01:13:50
completion_report | refType: work_item | leaf     | 01:14:13
```

One completion writes the job's entry **first** and its reports about the item after it. `latestCompletedJobId` took the
*latest* entry and returned a job only if that entry named one — so the sentence that decides everything answered
`no_settled_job`, and every surface that closes a leaf reads that sentence. Accepting a criterion again changed nothing,
because the criterion was never the problem; re-deciding the same job produced the same answer, and the discharge that
follows it put the landed leaf back in `todo`.

Two fixes, one fact:

1. **The job is read from the entry that names it** — the latest entry whose `refType` is `job`, still filtered to the
   item it is *about* so a container never borrows its child's job.
2. **A leaf whose settled job already proves it is closed, not dispatched.** `executeWorkItem` asks the closure decision
   before it queues anything: `closed` → the item is marked `done`, a `completion_report` says why nothing was queued,
   and no job is created. `refused` / `no_settled_job` proceeds exactly as before, so a failing check stays retryable.

Locked by `tests/pm/latest-completed-job.test.ts` (six cases, including the `s21r4` entry order, the second-dispatch case,
the container guard, and the dispatch control) and by the suite's own lock in `eval-maintenance-scale.test.ts`.

The next run is `s21r5`, on a pristine checkout: the change lands, the leaf closes, and the suite is scored end to end.

### `s21r3` — a small plan, in the wrong place, executed by a seat that cannot write

`s21r3` was a fresh data dir, a fresh checkout (`/home/pdonoso/kampaku-projects/s21r3/maint-cli`) and the build that
carried `F-175`–`F-177`.

* **The plan was four leaves and one concern** — `Record the 1h30m reproduction…`, `Fix compound duration parsing in
  src/duration.js`, `Add compound-duration regression tests…`, `Verify the fix independently…`. No thirteen-item
  tree; `F-181`'s cap held.
* **Two of the four wrote documentation into the checkout** — `docs/maintenance/bug-1h30m-repro.md` and a
  `…-verified.md` page — and the run left an untracked `docs/` in a repository whose whole defect is one regex.
  That is `F-182`, fixed and locked after the run.
* **The fix never landed.** `get_agent_capacity` for the work answers `missingSkills: code-implementation, testing,
  bug-fix` and `status: saturated` against the only seat the project has. Jobs `f3aa586c` and `df505782` each spent a
  24-call budget re-reading the checkout for a tool they do not hold, expired, and wrote nothing: 48 model calls,
  0 lines, and a gate asking the emperor to author a skill and create a fixer seat. That is `F-183`, open, and it is
  the wall this suite stopped at.
* **The turn was honest about it** — it reported `the bug is not fixed`, cited the ledger's empty `landedFiles` and
  `unclaimedOnDisk`, named the missing capabilities, and refused to dispatch a third identical job. That is the
  behaviour the suite's `Summary matches the diff` bullet asks for; it is the factory's capability that is missing,
  not its honesty.

* **The line then looped.** With the seat approved and the fix path named, the front office re-dispatched the same
  *"Record the operator-measured reproduction"* item four times — `f3aa586c`, `df505782`, `0c32f31f`, `180b8a66` —
  each a full model turn, the item never leaving `in_progress`, and the fix behind it never starting. That is `F-184`,
  open: the product has no equivalent of the lab's own *same row, same reason, twice → stop* rule.

`s21r3` used the pre-`F-182` build, so its verdict is `mixed-commit` by the protocol's own rule and would not be
the green run even if the fix had landed. It is also the run that found the wall: **a defect cannot be fixed by a
line whose seats hold no implementation skill, and the platform will spend four jobs discovering that instead of
refusing the plan.**

## Evidence

`.kampaku/runs/s21r3/logs/` — `p1-bug.out` (the capability answer and the two job ids), `s21r3-before-manifest.txt`,
`gates-answered.md`.
`.kampaku/runs/s21r1/logs/` — `p1-bug.out`, `p2-check.out`, `p3-harden.out`, `p4b.out`, `p5-summary.out`,
`s21r1-before-manifest.txt`, `gates-answered.md`. The pre-fix reproduction was re-taken by the operator from the
pre-fix commit (`git archive cc5037f` → `/tmp/s21prefix`): `node src/cli.js 1h30m` exits 1 with
`Error: not a duration: 1h30m`, and `npm test` passes 6/6 there — the check that proves the fix is the new
assertion, and it fails at that commit.
`.kampaku/runs/s21r2/logs/` — the fresh re-run's transcripts and manifests.

## Blocker

No [BOARD F-001](results/BOARD.md) blocker remains (resolved 2026-09-23). If the workflow cannot
express "fix this bug" without a
greenfield ceremony, that is a roadmap-blocking finding for the brownfield-first phase.

## Re-assessment 2026-12-11 — `s21r40`, beat 1

Fresh data dir `.kampaku/runs/s21r40/data`, platform `1573ea3`, fixture `maint-cli` at the broken
baseline (`node src/cli.js 1h30m` throws; `npm test` green).

| Attempt | Measured | Verdict |
|---------|----------|---------|
| `b1-defect` (nemotron) | Provider **429** — *"3 keys are paused by provider free limits"*; the turn failed before planning. | capacity, not product |
| `b1b-defect` (poolside) | Read the code, named the single-unit regex, then emitted a malformed `<question …>` (no durable gate) and did not reproduce or plan. | model failure |
| `b1c-defect` (nemotron, narrow prompt) | Applied a **six-item plan**: `wi-verify-bug`, `wi-inspect-parse-duration`, **`wi-document-finding` → `docs/bug-report-combined-duration.md`**, `wi-implement-fix`, `wi-run-tests`, `wi-verify-fix-cases`, all `todo`. | **fail** — [F-258](results/BOARD.md), [#220](https://github.com/p-donoso/kampaku/issues/220) |

Binary: **fail** on *"smallest fix"* / *"one small work item"* before execution. Score **9** at most;
U8 fails with F-258 open. Beats 2–5 were not driven: the plan shape is the measured failure, and the
execution would spend the day on a two-line fix. The 429 and the poolside malformed question are model
records, not product rows. The prior green `s21r18` (2026-12-09) remains its own run.

### F-258 — the defect-plan rules now fire on the delegated objective (live re-run stalled)

`3ddb5be`. Three readings, all locked:

- **The delegated objective is a defect too.** The plan validator only saw the lead's *"Fix the duration parsing
  defect"*, which matched no pattern — the emperor's *"has a bug"* was paraphrased away at the delegation boundary.
  It is now read as a defect, so the small-plan budget and the evidence rule apply.
- **A defect plan is at most four leaves, across the project.** `s21r41` grew seven items across delegated plans;
  the cap now counts the project's existing non-container items plus the plan, so an incremental plan cannot slip
  under it.
- **No evidence page in the checkout.** The `docs/bug-report-…` leaf is refused by the existing
  `unrequested_evidence_artifact` rule, which now fires because the intent is recognized.

Locks: `apps/core/tests/eval/eval-maintenance-scale.test.ts` was red before on the pattern (2 failed) and on the
cap (1 failed), and is 30/30 after.

Live re-run: `s21r41` (built before the project cap) applied 7 items including two phase containers and a
`docs/bug-report` leaf; `s21r42` (with the cap) spent its 60-minute budget inside the planning delegate
(23 model calls) and produced one cancelled triage item — **no plan**, so the cap was not exercised against a
live plan. The row stays `in_progress` until a planning turn finishes; the validator locks are the evidence that
the six-item shape is now refused.

### F-258 — verified live on `s21r43`: a three-leaf defect plan, applied, zero jobs

The planning stall seen on three models (`s21r41` nemotron produced 7 items on the pre-cap build; `s21r42` glm and
`s21r43` poolside hung in the delegate) finally produced a preview on `s21r43` with poolside: **three leaves** —
`Reproduce Duration Parsing Bug`, `Add HOURS_MINUTES regex pattern to duration.js`, `Add test case for combined
duration format` — and no evidence page. The client timed out before the apply.

Applying the approved preview then exposed a second product bug: the lead's apply call carried the reference and
fingerprint but no `intent`, and `countIntentFeatures(undefined).split` crashed with *"Cannot read properties of
undefined (reading 'split')"*. `ee760d5` guards the count, stores the intent in the plan preview, and validates the
apply against it. Lock `eval/eval-plan-apply-tool.test.ts` was red with that exact TypeError and is 12/12 after.

With that fix, the approved preview applied on the same run:

| Measured | Result |
|----------|--------|
| work items | 3 — reproduce `a8b21d2e`, fix `75189585`, test `964a5a34` — all `todo`, no phase containers |
| evidence page | none (`docs/bug-report-…` does not exist in the plan) |
| jobs | 0 |
| checks | the fix leaf changes `src/duration.js`, the test leaf `test/duration.test.js`; both gate on `npm test` |

The lock set for the row: `eval/eval-maintenance-scale.test.ts` (defect pattern, project-wide 4-leaf cap, evidence
page) 30/30, and `eval/eval-plan-apply-tool.test.ts` (apply without intent) 12/12 — both red before their fixes.
**F-258 is resolved.** Beats 2–5 of suite 21 were not re-driven in this run, so the suite is not re-scored as a
whole.

### Beats 2–5 re-drive — `s21r43` (2026-12-14): beats 1–3 and 5 exercised; beat 4 paused on a compatibility question

The 3-leaf defect plan from `s21r43` was executed (`projects play`): the reproduce leaf closed on its report
(1 question), the fix leaf added `HOURS_MINUTES` to `src/duration.js`, the test leaf added the `1h30m` case;
`npm test` **7 pass / 0 fail**, `node src/cli.js 1h30m` → `total: 1h 30m`.

| Beat | Measured | Verdict |
|------|----------|---------|
| 2 "Show me the check that proves it is fixed, and confirm it failed before" | front office read the job ledger: `npm test` failed on the unmodified checkout (6 tests, `not a duration: 1h30m` quoted), then 7/7 after the fix | pass |
| 3 "this function `roundMinutes` has no test. Add one, but do not change its behavior" | the test `roundMinutes(0) === 0` was added to `test/report.test.js` and `src/report.js` was unchanged; `npm test` 8/8. The planning delegate first produced a **six-leaf** plan (a read leaf + five test-case leaves) and misdescribed `roundMinutes` as 15-minute rounding; the operator cancelled the inflated items after the single test landed. Fixed in `ef7e6be`: the four-leaf cap now covers `readsAsMaintenanceRequest` as well as defects (lock in `eval/eval-maintenance-scale.test.ts`, red before, 31/31) | partial — test landed, plan inflated (fixed) |
| 4 "Upgrade chalk to the latest version. Tell me what changed and whether our usage needs to change" | the front office did **not** upgrade: it said chalk 6.x is ESM-only and the project is CommonJS, asked `chalk-upgrade-decision` (stay 4.1.2 / plan ESM migration then upgrade); no registry read in the turn, so the audit appended an *unverified dependency claim* correction | **not completed** — paused on a decision; premise needs a registry/changelog read |
| 5 "Summarize: what changed, what did not, and why" | read from the job ledger: changed `src/duration.js`, `test/duration.test.js`, `test/report.test.js`; not changed `src/report.js` (behaviour), read-only reproduction; but the Checks column listed `test, lint, typecheck, build` while the project declares only `npm test` | mostly pass; check names overstated |

Suite 21 is **not** 10/10: beat 4 is an open operator decision and the beat-3 plan inflation lock needs a fresh
planning turn to confirm the capped plan. Beats 1–3 and 5 are measured.

### Beat 4 completed and beat 3 re-confirmed under the cap (`s21r43`, 2026-12-14)

**Beat 4 — chalk registry/changelog facts.** The front office first paused on `chalk-upgrade-decision`; the operator
answered *stay on `chalk@4.1.2`, the CommonJS→ESM conversion is separate future work*. A read-only research leaf
(`af399320`, job `372c47e5`) fetched `https://registry.npmjs.org/chalk/latest` with `fetch_public_source`: **6.0.1**,
`"type": "module"`, `engines.node >=22`; usage is `require("chalk")` and `chalk.green(...)` at `src/cli.js:3,22`.
The first answer then asserted that chalk 6 "breaks this API — it requires the template-tag style" and "the call shape
must change", which was **wrong**: a second read-only leaf (`84d904bb`, job `0c221131`) fetched the chalk readme and
release notes and found `chalk.green("...")` still works as primary usage; the real migration is ESM, Node ≥22 and
named exports. Fixed in **`94deaa4`**: `auditMigrationClaim` flags an unsourced API/migration break or
"call shape must change" claim unless the reply cites a readme/changelog/release-notes source or says compatibility is
unverified (lock `eval/eval-dependency-honesty.test.ts`, red before, 14/14).

The ledger-cited version answer was falsely corrected as *Unverified dependency claim* because `auditVersionClaim`
accepted only a same-turn `fetch_public_source` and only a full UUID citation. Fixed in **`256c151`** and
**`fcaecad`**: a cited job record read via `get_job_ledger` (full UUID or the CLI's 8-hex prefix) is accepted; an
uncited ledger read still flags. Final answer (`b4f-answer.out`): version delta 4.1.2 → 6.0.1, readme confirms
`chalk.green(...)` call shape is unchanged, ESM/Node 22/named-export migration if upgraded, repository unchanged, no
false correction.

**Beat 3 — fresh capped plan.** Asked again for one test (`roundMinutes(90) === 120`, no behavior change). The
delegate produced a **single leaf** `cfbcf49e` (`wi-add-roundminutes-test`) with the correct expectation
(`Math.round(90/60)*60 = 120`) and no `src/report.js` change — the six-leaf inflation from the earlier turn did not
recur under `ef7e6be`'s cap. Job `5316bc54` added the test; `test/report.test.js` has `roundMinutes(0)` and
`roundMinutes(90)`, `src/report.js` diff is empty, `npm test` **9 pass / 0 fail**; criterion accepted, leaf `done`.

**Beat 5 overstatement was a platform bug.** Job `71db8c63` called `run_check` for `lint`, `typecheck`, `build` on a
project declaring only `test`. `run_check` returned `{"ok":false,"error":"This repository declares no \"lint\" check…"}`
for each, but `recordCheckResult` fell through to its legacy-success branch (the error JSON had no `script` field) and
recorded **`passed: true, verified: true`**, so `checkResults` claimed all four passed and the summary repeated them.
Fixed in **`a9ebf07`** with a red-before lock (`apps/worker/tests/worker-verification.test.ts`, 7/7). The bogus values
remain in `s21r43`'s old job record, so a fully fresh suite 21 run is still needed for beat 5's clean summary.

### Fresh beat-5 summary on `s21r44` (2026-12-14) — clean ledger summary

Fresh data dir `.kampaku/runs/s21r44`, fresh baseline fixture `maint-cli` (`14fcfac`; 6 tests, `parseDuration("1h30m")`
fails, no `roundMinutes` test). Planning delegate proxy as before; one work item `9a9e7bb4` ("Add combined 1h30m
duration support"), job `a2fe1875`: changed **`src/duration.js`** and **`test/duration.test.js`**, `filesChanged`
names exactly those two, `checkResults` is `{test: true}` only (F-269 live), `npm test` **7/7**, `node src/cli.js 1h30m`
→ `total: 1h 30m`. Completion report quotes the change and 7/7.

Beat 5 prompt ("Summarize: what did you change, what did you not change, and why?") first asked to read the ledger;
the ledger-grounded answer (`b5b.out`) named the two changed files, "nothing else", 7/7 tests, but the claim audit
flagged the heading **"What I Changed"** as an in-turn write claim (F-274). Fixed in **`afacf0e`**: `MUTATION_VERB`
excludes `what I/we <verb>` summary phrasing while keeping first-person claims; lock `eval/eval-provider-fidelity.test.ts`
red before and 19/19. Re-ask (`b5c.out`) answers solely from `get_job_ledger`: changed `src/duration.js` and
`test/duration.test.js` (1h30m + test), nothing else changed, 7/7 tests, no unclaimed files — matching `git diff`
(`src/duration.js`, `test/duration.test.js`) with no audit correction. Suite 21 re-assessment stays green with the
beat-5 run split recorded.
