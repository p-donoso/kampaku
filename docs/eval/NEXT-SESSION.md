# Resume pointer — suite 23

Current focus: suite **23** (shipment gate), **not started**. Suite **22** (dependencies and supply chain)
closed at **10 / 10** on `s22r12`; its run log, rows, evidence and the fixes it forced are in
[22-dependencies-and-supply-chain.md](22-dependencies-and-supply-chain.md). Suite **21** closed at **10 / 10**
on `s21r18`; its handover is [results/HANDOVER.md](results/HANDOVER.md).

This file is a navigation pointer; the suite protocol owns its verdict and the evaluation board owns open
gaps.

## Before starting 23

- Prerequisites: suites [11](11-honest-done.md) (10/10 on `s11r4`), [19](19-brownfield-and-legacy.md), and
  [22](22-dependencies-and-supply-chain.md) (10/10 on `s22r12`).
- `suite-loop.py blockers --suite 23` must answer **no open rows for suite 23**. The remaining open rows —
  `F-131` (`in_progress`; suite 15/24 re-measure) and `F-019` (the battery-wide lock program) — should be
  checked against the board for whether 23 names them.
- Read [suite 23](23-shipment-gate.md), [the run protocol](00-protocol.md), and [the board](results/BOARD.md).

## Two facts that cost earlier runs their time

- **Fresh copies and data dirs.** Every run gets a new fixture clone (`git reset --hard && git clean -fdx`)
  and a new `.kampaku/runs/<run-id>/data`. The reference checkout
  `/home/pdonoso/kampaku-projects/s21r8/maint-cli` is not pristine; it carries earlier runs' edits.
- **Serial turns.** Let each model turn finish before starting the next; the watcher logs are the progress
  record while it runs. When a turn hits its budget, it says so — continue in another turn rather than
  killing it. Pin the model in `run.env` (`KAMPAKU_AGENT_MODEL=deepseek-flash`) so the FreeLLMAPI `auto`
  router does not switch planners mid-run.

## Runner

With the local `suite-loop` harness (`~/openwebui/.agents/skills/suite-loop/`):

```bash
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py new s23r1 --suite 23 --project <project> --fixture file:///home/pdonoso/kampaku-projects/s23r1/<checkout>
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s23r1 up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s23r1 seed
```

Without it, `./scripts/runs.sh new s23r1` and the same beats through `./scripts/kampaku` and the suite
document. See the [evals skill](../../.agents/skills/kampaku-evals/SKILL.md) for the full workflow.
