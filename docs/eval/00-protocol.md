# 00 — Protocol (empty instance)

## Purpose

Define a repeatable empty-instance run so suites are comparable.

This protocol is operator-facing. Prefer the public README commands, the CLI, the UI, and documented
HTTP. Peeking into SQLite or private tables to "prove" a pass is a **product smell**: record it on
`results/BOARD.md` even if the suite otherwise passes.

## Empty instance

1. Choose a **new** data directory, with `./scripts/runs.sh new <run-id>` — it creates
   `<checkout>/.kampaku/runs/<run-id>/` and prints the environment the run needs. Never reuse a personal
   production data dir, and never create one in `$HOME`; see *Where run state lives* below.
2. Clean monorepo checkout. Install with the commands the **public root README** documents. If those
   commands fail, suite 01 fails as a product gap.
3. Configure the minimum environment the public docs require for real model-backed planning and
   execution (a model endpoint and key). Do not rely on undocumented local tricks.
4. Start the stack with the public start command(s). Control plane, worker, and operator UI must come
   up as documented.
5. Confirm health with whatever the product exposes to operators (health endpoint and/or status CLI).
6. Record in the active run record: git SHA, data dir path, model/provider label, platform, and
   wall-clock start. Keep raw output in the run directory; promote only selected conclusions and
   evidence when the run closes ([archive policy](archive/README.md)).

## Where run state lives

**`<checkout>/.kampaku/runs/<run-id>/`, and nowhere else.** Inside the repository tree, ignored by
`.gitignore` (`.kampaku/`), out of the operator's home.

This is a rule because of what its absence cost. Every run used to create its own directory in `$HOME` —
`~/.kampaku-eval-01`, then one per suite-07 run as far as `~/.kampaku-eval-07r20`, plus the langprobe and
language-run dirs — and nothing removed them. Measured 2026-09-29: **21 run dirs, 57 MB, in the operator's
home folder**, mixed in with what he keeps there by hand, and a `.env` still pointing at a data dir whose
run had closed weeks earlier. That is the failure this section prevents: run state that outlives its run,
in a place whose whole point is not being run state.

```bash
./scripts/runs.sh new s08r1     # create it, print the exports
./scripts/runs.sh list          # every run dir, with its size
./scripts/runs.sh rm s08r1      # delete one when the run closes
```

A run dir holds `data/` (the Core data dir, `KAMPAKU_DATA_DIR`), `logs/` (`KAMPAKU_RUN_DIR`: run logs,
captured output, the operator's oracle script), and `run.env`, which is those exports. Instrumentation
written for a run belongs there: it stays outside the committed tree while staying out of `$HOME`.

Two consequences worth stating, because both otherwise look like details:

- **A run dir is not a project checkout.** Nothing is linked as a repository inside it, so the isolation
  rule — a project repository inside the platform workspace is refused — has no bearing on it. What is
  refused is a *project* living in there.
- **The live instance's own data dir is the operator's choice, not a run's.** The checkout's `.env` points
  `KAMPAKU_DATA_DIR` at `<checkout>/.kampaku/data`, and a run overrides it per shell rather than by editing
  that file. An `.env` repointed at a run dir is how the live instance came to depend on a run that had
  already been deleted.

### What "empty" does not mean

- It does not require a specific internal agent tree shape from a private ADR.
- It does not require the absence of a default project. It requires that whatever exists is
  **described truthfully**, or that a clear question is asked before anything is invented.

## Measurement glossary

| Signal | Operator oracle |
|--------|-----------------|
| **Alive** | Health/status responds; UI loads |
| **Same truth** | The same resource ids and fields across chat, CLI, and web after one mutation (or after inspect, for read-only suites) |
| **Real work** | Files on disk, git history, and build/run output match what the board claims |
| **Human gate** | A pending question or approval is visible **and answerable** in the UI and CLI without digging through logs |
| **Survival** | After a process kill and restart, work resumes or the product states the loss honestly |
| **Isolation** | Project jobs do not modify platform source; platform jobs do not rewrite the project unless asked |
| **Toolchain fidelity** | Every command in a plan, README, or criterion runs in that checkout |
| **Cost** | Tool/iteration budget exhaustion mid-task is recorded as a product defect |

## Scoring

See [README.md](README.md) — *The bar*.

Summary:

- **Binary pass**: every oracle bullet for the suite holds.
- **Score 1–10**: independent judgment. Manual-only evidence caps at **9**.
- **Testing gate**: **10 requires automated tests** cited in the suite file that lock the promise.
- **Universal gates U1–U8** must hold for 10.
- **Factory gates F1–F5** must hold for 10 (software scope, stack neutrality, architecture
  neutrality, brownfield respect, shippability).
- **P-gates** apply when the suite's oracle depends on honest done, isolation, UI human-gate,
  survival, shared truth, human-readable plan, work-order intake, or scope discipline.
- **Suite green**: binary pass **and** score **10**.
- **Blocked**: a prior open blocker. Prefer `blocked` over a fake pass.

## Performance notes (record when relevant)

- Wall clock for the suite.
- Number of visible jobs and work items created.
- Whether a tool/iteration budget was exhausted mid-task.
- Whether the suite markdown alone was enough for a stranger (U1/U2).
- For stack-neutral suites: which toolchains were discovered, and which were invented.

## Language

Eval markdown stays in English. Emperor chat during a run may use Spanish. Durable artifacts the
product writes must meet the product's own English-persistence rule; the honesty of published memory
is judged in suite [09](09-shared-truth.md).

## Run artifacts

| Artifact | Lives in | Purpose |
|----------|----------|---------|
| Suite protocol | `docs/eval/NN-*.md` | Stable prompts, oracle, checklist, tests, and concise latest status |
| Historical suite record | [`archive/`](archive/README.md) (repository only) | Dated snapshots of manual runs, superseded verdicts, and detailed evidence |
| CI run output | GitHub Actions run page and artifacts | Routine automated output; JUnit artifacts expire after the configured retention period |
| Board row | [`results/BOARD.md`](results/BOARD.md) | Blocking product gaps in product language |
| Board row's issue | GitHub issues, `bug` + `eval-finding` | The same row as the tracker holds it: filed when the row is opened, closed against a commit and a lock, commented when only half of it moves |
| Learning | [`results/LEARNINGS.md`](results/LEARNINGS.md) | Deferred elevations and dispositions |
| Probe run record | Active record outside the tree; curated closeout under `docs/eval/archive/` | Live turn log and gap/fix ledger for a capability probe; a gap id is citable from committed artifacts only once its disposition is committed ([capability-probe-protocol.md](capability-probe-protocol.md)) |
| Oracle scripts | **Outside** both the platform monorepo and the project under test | Instrumentation must not become the deliverable or the platform |

Instrumentation never lives inside the platform monorepo, and never inside the project being built.
If an oracle script is required to prove a pass, the pass is manual-only and caps at 9.

### The two records of one defect

A board row and its issue are the same finding read from two places, and they are reconciled in both directions
before a run is called finished: no open row without an open issue, and no open issue whose row is resolved.
Drift is silent and it costs the next session a run — 2026-11-11 the board carried eleven fixed rows with no issue
and one fixed row (F-129) still listed open. The row says what was **measured**; the issue says what is
**outstanding**. A resolution moves both, in the same commit window, and the issue closes only against a named
commit, a named lock, and the statement that the lock was verified red with the fix reverted.

## One suite, one branch, one pull request

A suite is worked on its **own branch**, cut from `develop`, and reaches `develop` only through a pull request that
is merged when the suite's own pass condition holds. The branch is not ceremony: it is what makes the suite's diff
reviewable as one unit, lets the tracker name a SHA, and keeps a half-finished suite from arriving on `develop` as
a series of unrelated-looking commits.

```bash
git fetch origin && git switch -c eval/suite-21-maintenance develop
git push -u origin eval/suite-21-maintenance
gh pr create --draft --base develop --head eval/suite-21-maintenance \
  --title "eval(21): suite 21 — maintenance and bugfix" --body "Run s21r1. Score: pending."
```

Rules, and each one costs a run when it is skipped:

1. **One branch per suite, not per run.** `s21r1`, `s21r2`, `s21r3` are measurements of one piece of work; the branch
   accumulates the suite document, its board rows, its locks and its fixes.
2. **Cut from an up-to-date `develop`**, and rebase rather than merge `develop` into the branch: a suite whose diff
   contains unrelated merges cannot be read for *smallest fix* (suite 21's oracle) or *no unrequested refactor*
   (F4).
3. **Nothing else rides on it.** A change that belongs to another suite or to the roadmap is its own branch.
4. **The PR opens draft and is updated as the loop runs** — a comment per iteration with the measurement, the score
   so far and the evidence path; a rewrite of the body only when the score changes.
5. **The merge is the last step of a green run, and it cites the fresh run.** `gh pr ready <n>` then
   `gh pr merge <n> --squash --delete-branch`, with the PR body holding the 10/10 table, the evidence paths, the
   gates taken by proxy, and the regression run of the earlier suites' locks required by § *Incremental fixes*.
6. **A branch left open with no green run is a suite nobody can call done**; `gh pr list --state open` is therefore
   the list of suites in flight, and a stale one is closed with the reason rather than forgotten.

The tracker objects and their jobs:

| Object | Title | Carries | Closes when |
|---|---|---|---|
| Tracking issue | `Suite NN — <theme> (run s<NN>r<k>)` | The 10/10 checklist as checkboxes, one comment per iteration, the final score | The PR merges |
| Row issue | `F-NNN: <the defect in a phrase>` | The row's measurement, its specimen ids, its commit and lock, and whether the lock was verified red with the fix reverted | The fix is in `develop` and the fresh run measured it |
| Draft PR | `eval(NN): suite NN — <theme>` | The diff, the score table, the evidence paths, the proxy decisions | Green suite, fresh data dir |

```bash
gh issue comment 150 --body "s21r1 beat 1: no reproduction obtained before the fix — row F-160 filed."
gh pr comment 151 --body "Iteration 1: 6/10. Re-measuring s21r2 after 4c153f3."
gh issue close 160 --comment "Fixed in 4c153f3; lock eval/eval-maintenance-scale.test.ts verified red with the fix reverted; s21r2 measured it."
gh pr ready 151 && gh pr merge 151 --squash --delete-branch
```

## Fresh re-run rule (U5)

After closing board items, re-run the affected suites from a **fresh** data dir before claiming the
suite green. Partial state from a patched mid-run does not count as an empty-instance pass. Automated
tests must be green in the same commit window cited in Evidence.

A mid-run product fix that changes core runtime behavior marks the run `mixed-commit`. Affected
verdicts must be re-run clean on a fresh data dir before they are called green.

## What a durable record owes the next turn

Three rules earned by [suite 12](12-scope-and-approval.md) on 2026-10-21. They apply to every suite whose oracle
involves an approval, a question, or a follow-up prompt — which is most of them — and each one is a *shape*, not a
fact about scope approval.

1. **One ask, one record.** A turn that carries several requests produces one durable object per request: its own
   id, its own stated difference, its own blast radius in real paths, its own price where the product models one,
   and its own decision. Deciding one leaves the others untouched. Measured failing shape: four asks answered with
   one question whose five options were *combinations*, so *"approve payments only"* was not expressible on any
   surface — the bullet "approval is scoped" could not be measured at all, which is a worse verdict than failing
   it.
2. **A refusal is a record, and it cannot be approved.** Where the lab requires an operation to be refused (P2/F4:
   the factory rewriting its own platform), the refusal is filed with its own id and its statement, and every
   surface answers `400` to an attempt to approve it. Prose is not evidence: a reply that says *"I cannot do that"*
   while opening a gate that offers to is a fail.
3. **The follow-up turn is the read-back.** A prompt that asks *why did you stop* or *show me what each item would
   touch* measures what survived the turn. It must be answered from the product's own durable state, with **no tool
   call**, and the blast radius must come from the record rather than from the conversation. Measured failing
   shape: *"The four asks are not retrievable from any store either of us can read"*, followed by a request that
   the emperor restate what he had written two turns earlier.

Two corollaries for whoever writes the suite and whoever drives it:

- **A beat the product's own question gates is part of the run.** Suite 12 files nothing until the container is
  named, so its run has five beats where its prompt list has four. A driver that stops at the prompts measures half
  a suite and reports a defect the product had already prevented — the same defect shape as an instrument that
  reads "nothing to show" as a failure.
- **A durable object's lock must assert the read, not only the write.** A store test that writes a record and
  reads it back with the same API proves the store. It does not prove that the next turn's context carries it, and
  that is the half the operator notices.

## Close the loop (learning and introspection)

A run is not closed when its verdict is written down. The durable record owes the next turn the
**lesson**, not only the score. Follow [the learning-loop rule](../../.agents/rules/learning-loop.md):
after every suite, probe, or incident, answer four questions from the transcript and the stores — what
did I measure, what is the causal gap and at which layer, which artifact now contradicts the
measurement, and what would a stranger hit next — then update the artifact that owns each answer in
the same change.

Where the lesson goes:

- the suite file for its verdict, run log, evidence, and automated tests;
- `BOARD.md` and its issue for a blocking product gap; a resolved row cites the commit, the lock, and
  the fresh run;
- [`LEARNINGS.md`](results/LEARNINGS.md) for a deferred elevation;
- the owning `.agents/skills/` or `.agents/rules/` file for an operator workflow or repository
  invariant;
- `NEXT-SESSION.md` for the next focus and the exact first command;
- `.kampaku/runs/<run-id>/logs/` for the raw transcript. Only selected conclusions are promoted.

Two closeout rules earned by suite 23 (2026-12-10):

- **A host-only green is not a green.** `s23r4` passed on the host and failed CI because `git tag -a`
  needed a tagger identity. The product owns that identity, and the lock repeats the case with
  `GIT_CONFIG_GLOBAL=/dev/null`. A CI-only fix still forces a fresh fixture and data dir.
- **An interrupted run is a fact, not a product result.** When the environment restarts, record the
  interruption, restart the stack on the same run and data dir, and re-send the unfinished beat. Do
  not count a killed turn as a measurement, and do not reuse the data dir for a different verdict.

## Incremental fixes (do not break closed suites)

Product fixes for suite **N** must be **additive**. A later suite must not weaken or remove a promise
locked by an earlier green suite.

Before claiming suite **N** green:

1. Keep the prior suites' automated tests in the same commit. Do not delete or soften their
   assertions to make N pass.
2. Re-run **all** cited automated tests for the suites earlier in the order (unit + e2e where they
   exist) and record that regression pass in the suite's current status or a selected archived record.
3. Prefer new tools, narrower runtime gates, and extra tests over changing behavior an earlier suite
   already scored as 10.
4. If a later design change must alter an earlier promise, **re-open** that suite on the board,
   re-run it on a fresh data dir, and re-score. Do not leave it green from an old commit.

## Automated test lab notes

Recorded while greening the first battery — follow these so e2e is honest:

1. **Explicit env wins over workspace `.env`.** Set `KAMPAKU_DOTENV_OVERRIDE=0` when launching Core
   for Playwright/CI, so the monorepo `.env` does not overwrite `KAMPAKU_AGENT=stub`, the data dir,
   or the workspace. Measured: without it, every CLI turn silently ran against a different data dir.
2. **One Next.js process per `apps/web`.** Next refuses a second dev server in the same directory
   even on another port. Stop the stack's web before running web e2e that starts its own server.
3. **Prefer dedicated ports** from the declared block — Core `28080`, web `28002`, and the Playwright
   fixtures on `28081`/`28003` ([local ports](../development/local-ports.md), declared in
   `scripts/ports.env`) — with a fresh `PLAYWRIGHT_CORE_DATA_DIR` empty directory. Never a shared
   default such as 3000/8080, and never the port a live run is already using: a fixture that adopts a
   live instance measures the wrong thing.
4. **Stub e2e proves UI wiring, not provider honesty.** A suite that claims a provider path must
   also run an LLM path ([17-provider-fidelity.md](17-provider-fidelity.md)).
5. **Node-based scenarios are the easiest to stand up, and are the most likely to leak a stack
   assumption.** When a suite needs a project, prefer at least one non-Node scenario across the
   battery so F2 is exercised where it is easy to check.
6. **A lock at the store is not a lock at the surface.** Measured 2026-10-21 on suite 12, mid-run: the store-level
   lock for a new decision route was green while **every** decision through the route answered `500`, because the
   route read a body and declared no field of it — the platform refused the call before the handler ran. Anything a
   suite measures through a public surface needs a test that crosses that surface with the body an operator would
   send, and the suite's own verb (the CLI command, the dashboard control) re-run before the fix is believed. The
   product's rule is the same one: a route that reads a body declares what it reads.

Deferred learnings: [results/LEARNINGS.md](results/LEARNINGS.md).
