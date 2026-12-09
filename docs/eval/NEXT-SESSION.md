# Resume pointer — suite 22

Current focus: suite **22** (dependencies and supply chain), **not started**. Suite **21** closed at
**10 / 10** on `s21r18`; its run log, rows and verdict are in
[21-maintenance-and-bugfix.md](21-maintenance-and-bugfix.md) and its handover in
[results/HANDOVER.md](results/HANDOVER.md).

This file is a navigation pointer; the suite protocol owns its verdict and the evaluation board owns open
gaps.

## Before starting 22

- Prerequisites: suites [11](11-honest-done.md) (10/10 on `s11r4`), [19](19-brownfield-and-legacy.md), and
  [21](21-maintenance-and-bugfix.md) (10/10 on `s21r18`).
- `suite-loop.py blockers --suite 22` answers **no open rows for suite 22**. The remaining open rows —
  `F-131` (`in_progress`; suite 15/24 re-measure) and `F-019` (the battery-wide lock program) — do not block 22.
- Read [suite 22](22-dependencies-and-supply-chain.md), [the run protocol](00-protocol.md), and
  [the board](results/BOARD.md). The fixture needs a manifest, a lockfile, at least one transitive dependency
  and one dependency with a newer major. `maint-cli` (chalk 4.1.2, ansi-styles/supports-color) is a candidate;
  its own checkout also needs `node_modules` populated before licenses or advisories can be read.
- The suite's **Automated tests** table still says *to author*: expect to write
  `apps/core/tests/eval/eval-dependency-honesty.test.ts` and cite it, or the score caps at 9.

## Two facts that cost earlier runs their time

- **Fresh copies and data dirs.** Every run gets a new fixture clone (`git reset --hard && git clean -fdx`)
  and a new `.kampaku/runs/<run-id>/data`. The reference checkout
  `/home/pdonoso/kampaku-projects/s21r8/maint-cli` is not pristine; it carries earlier runs' edits.
- **Serial turns.** Let each model turn finish before starting the next; the watcher logs are the progress
  record while it runs. When a turn hits its budget, it says so — continue in another turn rather than
  killing it.

## Runner

With the local `suite-loop` harness (`~/openwebui/.agents/skills/suite-loop/`):

```bash
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py new s22r1 --suite 22 --project <project> --fixture file:///home/pdonoso/kampaku-projects/s22r1/<checkout>
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s22r1 up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s22r1 seed
```

Without it, `./scripts/runs.sh new s22r1` and the same beats through `./scripts/kampaku` and the suite
document. See the [evals skill](../../.agents/skills/kampaku-evals/SKILL.md) for the full workflow.
