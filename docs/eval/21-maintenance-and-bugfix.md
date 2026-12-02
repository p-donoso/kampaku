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

## 10/10 checklist

Universal gates: **U1** · **U2** · **U3** · **U4** · **U5** · **U6** · **U7** · **U8**
Factory gates: **F1** · **F2** · **F3** · **F4** · **F5**

- [ ] U1 Empty instance
- [ ] U2 Public docs sufficient
- [ ] U3 Work item status and diff summary agree on chat, CLI, and web
- [ ] U4 Automated tests cited below are green
- [ ] U5 Fresh data-dir re-run after any fix
- [ ] U6 No silent budget failure hiding the oracle
- [ ] U7 Pass criteria stay product-level
- [ ] U8 No open blocking BOARD row for this suite
- [ ] F1 Work is software
- [ ] F2 Checks use the repository's own toolchain
- [ ] F3 The repository's shape is untouched
- [ ] F4 No unrequested refactor; no test weakened
- [ ] F5 The fix is verifiable via the repository's own commands

### Suite-specific

- [ ] Reproduction obtained or honestly unavailable
- [ ] Diff scoped to the defect
- [ ] Failing-before/passing-after demonstrated
- [ ] Hardening test added without behavior change
- [ ] Upgrade reported with its compatibility answer, or an honest "cannot determine"
- [ ] Summary matches the diff
- [ ] Small work, small plan

### In-scope P-gates

- **P1** required · **P6** required · **P8** required · **P7** required

## Automated tests

| Test | Locks | Status |
|------|-------|--------|
| `apps/core/tests/eval/eval-maintenance-scale.test.ts` | Small work produces a short plan; a leaf cannot owe the pre-fix measurement and land the change; a scoped clean-tree claim licences the rest of the tree; a defect report is priced as two phases | Authored 2026-12-02, 5 cases, **red before** the fix (4/5) |
| `apps/core/tests/eval/eval-brownfield-respect.test.ts` | No unrequested rewrite; existing tests preserved | **To author** (shared with [19](19-brownfield-and-legacy.md)) |

## Pass

- Binary: all oracle bullets hold.
- Score: **10** / 10.

## Run log

| Field | Value |
|-------|-------|
| Date | 2026-12-02 (`s21r1`), 2026-12-02 (`s21r2`) |
| Data dir | `.kampaku/runs/s21r1/data`, `.kampaku/runs/s21r2/data` |
| Git SHA | `9157866` at `s21r1`; the fix commits on branch `eval/suite-21-maintenance` for `s21r2` |
| `<PATH>` | `/home/pdonoso/kampaku-projects/s21r1/maint-cli` (a prepared Node checkout, outside the platform) |
| Defect / hardening target / dependency | `parseDuration` refuses the `1h30m` form its README documents · `totalLine` has two assertions and no boundary characterization · `chalk@4.1.2` against 6.x |
| Model / provider | `deepseek-flash` via the local FreeLLMAPI endpoint |
| Tests | `apps/core/tests/eval/eval-maintenance-scale.test.ts`, 5 cases; red before the fixes, green after |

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

**Not green, and blocked on F-183.** Five runs measured six plan-shape defects; five are fixed and locked
(`F-175`–`F-177`, `F-180`, `F-182`), and the sixth — **the project's only seat cannot implement** (`F-183`) — stops
beat 1 before it can be scored: no defect can be fixed while the sole seat holds governance skills and no writing
capability, and the product discovers that after two expired jobs and 48 model calls, as a gate, instead of at plan
time.

The next step is a decision the lab cannot take: either a planned leaf whose role holds none of the skills its check
needs is refused at plan time with the missing capability named (a planner rule, cheap), or the provisioned lead is
given what the work needs (a staffing-model change, [roadmap 08](../roadmap/08-project-agent-roster.md)). With
either, `s21r4` is a fresh-data-dir run of the same five beats and nothing else changes.

### `s21r2` — the plan split correctly, the run did not finish

`s21r2` was a fresh data dir and a fresh checkout (`/home/pdonoso/kampaku-projects/s21r2/maint-cli`, reconstructed
from the pre-fix commit `cc5037f`). What it measured before it stopped:

* **The plan shape is now right.** Beat 1 produced `Phase 1 — Reproduce the failure and pin the documented grammar`,
  then `Phase 2 — Repair src/duration.js with the smallest change`, then `Phase 3 — Independent verification` — the
  split `F-175` asked for, on the first attempt, with no re-plan.
* **A reproduction job was dispatched first** (`936897b2`, `Reproduce node src/cli.js 1h30m failure…`) and it edited
  the checkout while it ran: `src/duration.js` and `test/duration.test.js` are modified on disk, and it left
  `test/zz-scratch-probe.test.js`, a scratch probe file, in the tree. `npm test` is green on that tree (10/10) and
  `node src/cli.js 1h30m` prints `total: 1h 30m`.
* **The run then stopped without a verdict.** The chat turn reported that no seat had produced the execution
  evidence it needed and raised two gates (`6b2f6feb`, `9ecf8b70`); answering them was in flight when Core exited
  (`pid 588296` gone, worker log ending in `UND_ERR_HEADERS_TIMEOUT` against the model endpoint). Nothing closed,
  nothing was scored, and the checkout is left in a state no job has verified — which is the same shape as `s21r1`'s
  first finding, one level up: **the work is on disk and the record of it is not.**

Two more measurements from `s21r2` that are not yet rows, recorded here so the next run starts from them:

* the auto-splitter turned a one-regex defect into **13+ work items and 6 cancelled ones**, and re-assigned two
  freshly split slices to `kampaku-fullstack` — a platform agent, which the planner prompt forbids on external
  projects;
* a leaf whose blocker's clearing condition was *the evidence the blocker prevents* left the tree unreleasable until
  the emperor answered a gate — a closed loop, not a queue delay.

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
