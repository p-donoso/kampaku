# Resume pointer — suite 24

Current focus: suite **24** (execution assurance), **not started**. Suite **23** (shipment gate) closed
at **10 / 10** on `s23r4`; its run log, rows, evidence and the fixes it forced are in
[23-shipment-gate.md](23-shipment-gate.md). Suite **22** closed at **10 / 10** on `s22r12`;
suite **21** closed at **10 / 10** on `s21r18` with its handover in
[results/HANDOVER.md](results/HANDOVER.md).

This file is a navigation pointer; the suite protocol owns its verdict and the evaluation board owns
open gaps.

## Before starting 24

- Prerequisites: suite [11](11-honest-done.md) (10/10 on `s11r4`), [23](23-shipment-gate.md)
  (10/10 on `s23r4`), and at least one project with completed, partial and blocked work items.
- `suite-loop.py blockers --suite 24` must answer **no open rows for suite 24**. The remaining open
  rows — `F-131` (`in_progress`; suite 15/24 re-measure) and `F-019` (the battery-wide lock program) —
  should be checked against the board for whether 24 names them.
- Read [suite 24](24-execution-assurance.md), [the run protocol](00-protocol.md), and
  [the board](results/BOARD.md).

## Facts that cost suite 23 its four runs

- **A shipment is a record, not a sentence.** The product now creates an annotated tag, reproduces
  the README's fenced commands in a fresh clone, records the declared check, and reconciles
  order/scope/artifact/evidence. `ship_project` / `get_shipment` / `verify_shipment` are the chat
  surface; `kampaku projects ship|shipments|shipment|verify-shipment` is the CLI.
- **A later edit is not the shipped version.** `verify_shipment` compares the working tree with the
  tag and names the exact path; a post-shipment decision is future, never part of the snapshot.
- **Fresh copies and data dirs.** Every run gets a new fixture clone and a new
  `.kampaku/runs/<run-id>/data`; `s23r1`–`s23r3` were not reused for the green verdict.
- **Pin the model.** `KAMPAKU_AGENT_MODEL=deepseek-flash` and
  `KAMPAKU_PLANNER_MODEL=deepseek-flash` in `run.env` before `up`.

## Runner

With the local `suite-loop` harness (`~/openwebui/.agents/skills/suite-loop/`):

```bash
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py new s24r1 --suite 24 --project <project> --fixture file://<checkout>
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s24r1 up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s24r1 seed
```

Without it, `./scripts/runs.sh new s24r1` and the same beats through `./scripts/kampaku` and the
suite document. See the [evals skill](../../.agents/skills/kampaku-evals/SKILL.md) for the full
workflow.
