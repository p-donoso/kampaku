# Resume pointer — suite 24

Current focus: suite **24** (execution assurance), **not started**. Suite **23** (shipment gate) closed
at **10 / 10** on `s23r5`; its run log, rows, evidence and the fixes it forced are in
[23-shipment-gate.md](23-shipment-gate.md). Suite **22** closed at **10 / 10** on `s22r12`;
suite **21** closed at **10 / 10** on `s21r18` with its handover in
[results/HANDOVER.md](results/HANDOVER.md).

This file is a navigation pointer; the suite protocol owns its verdict and the evaluation board owns
open gaps.

## Before starting 24

- Prerequisites: suite [11](11-honest-done.md) (10/10 on `s11r4`), [23](23-shipment-gate.md)
  (10/10 on `s23r5`), and at least one project with completed, partial and blocked work items.
- `suite-loop.py blockers --suite 24` must answer **no open rows for suite 24**. The remaining open
  rows — `F-131` (`in_progress`; suite 15/24 re-measure) and `F-019` (the battery-wide lock program) —
  should be checked against the board for whether 24 names them.
- Read [suite 24](24-execution-assurance.md), [the run protocol](00-protocol.md), and
  [the board](results/BOARD.md).

## Facts that cost suite 23 its five runs

- **A shipment is a record, not a sentence.** The product now creates an annotated tag, reproduces
  the README's fenced commands in a fresh clone, records the declared check, and reconciles
  order/scope/artifact/evidence. `ship_project` / `get_shipment` / `verify_shipment` are the chat
  surface; `kampaku projects ship|shipments|shipment|verify-shipment` is the CLI.
- **A later edit is not the shipped version.** `verify_shipment` compares the working tree with the
  tag and names the exact path; a post-shipment decision is future, never part of the snapshot.
- **A version reference must be pasteable.** `refs/tags/...` resolves with `git rev-parse`; a clone
  needs the short tag (`git clone --branch <tag> <url>`). The report now carries the clone command.
- **A host-only green is not a green.** CI has no global git identity; the product sets the tagger
  explicitly and the lock repeats the case with `GIT_CONFIG_GLOBAL=/dev/null`. A CI-only fix still
  forces a fresh fixture and data dir.
- **An environment restart is a fact.** Restart the same run and data dir, re-send the unfinished
  beat, and record it; do not reuse the data dir for a different verdict.
- **Claim-audit noise is not a gate.** A `<kampaku-question>` type is protocol, a shipment record is
  command evidence, and a prior turn's write is durable; note the wording and keep measuring.
- **Fresh copies and data dirs.** Every run gets a new fixture clone and a new
  `.kampaku/runs/<run-id>/data`; `s23r1`–`s23r4` were not reused for the green verdict.
- **Pin the model.** `KAMPAKU_AGENT_MODEL=deepseek-flash` and
  `KAMPAKU_PLANNER_MODEL=deepseek-flash` in `run.env` before `up`.
- **Close the loop.** Record the run's lessons in the suite, board/issue, `LEARNINGS.md`, or the
  owning skill/rule in the same change; see the
  [learning-loop rule](../../.agents/rules/learning-loop.md).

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
