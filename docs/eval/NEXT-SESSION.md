# Resume pointer — suite 24 closed, suite 25 next

Current focus: suite **25** (factory arc) has not started. Suite **24** (execution assurance) closed at
**10 / 10** on `s24r5` (`9431ad0`); its run log, evidence and the five fixes it forced are in
[24-execution-assurance.md](24-execution-assurance.md). Suite **23** closed at **10 / 10** on `s23r5`;
suite **22** on `s22r12`; suite **21** on `s21r18`.

This file is a navigation pointer; the suite protocol owns its verdict and the evaluation board owns
open gaps.

## Before starting 25

- Run `python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 25`. A suite starts
  only when no `open` row blocks it.
- Read [suite 25](25-factory-arc.md), [the run protocol](00-protocol.md), and the
  [board](results/BOARD.md). `F-019` (battery-wide locks, `#22`) stays open for the suites that still
  lack locks; suite 24's locks are committed and cited in its table.
- `F-131` is `in_progress` for suite **15**: its 24-side behavior was re-measured green on `s24r5`
  (a container with a done child reads `done` on the overview and `release` returns `done`), while the
  live 15 re-measure remains on `#77`. Treat it as not-open for 24 and as outstanding for 15.

## Facts suite 24 established (use them, do not re-learn them)

- **A rejection names its cause.** Closure refuses `checks_not_run: test`, `evidence_failed: test`, and
  `invalid evidence record: "<subject>" references no acceptance criterion`; blocker resolve/retry name
  the active job id and status.
- **A plan's omissions are a public decision.** `POST /api/v1/plans/validate` and `kampaku plans validate`
  refuse `uncovered_requirement` and `scope_decision_without_reason` by requirement id. The plan schema
  carries `scope_decisions` (`requirement_id`, `decision`, `reason`).
- **An empty job is not proof.** A manual criterion with no decision is `criteria_without_evidence`; the
  gate opens and an accepted decision closes it. A job that recorded at least one check keeps the legacy
  check-result path.
- **A requeue has a precondition.** `blockers resolve` and `work-items retry` refuse while a job holds the
  item; a retry the gate refuses restores `blocked`, never leaves `todo`.
- **The public evidence read is part of the record.** `GET /api/v1/jobs/:jobId/evidence` accepts the
  current `subjectType` shape (and the legacy `kind`); a Python `make check` and a Rust `cargo test` job
  produce the same `subjectType` / `format` / `verificationMethod` fields.
- **A directory named `tests` is not a language.** A foreign manifest outranks the Python `tests/` guess
  in both toolchain readers.

## Runner

With the local `suite-loop` harness (`~/openwebui/.agents/skills/suite-loop/`):

```bash
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 25
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py new s25r1 --suite 25 --project <project> --fixture file://<checkout>
# pin KAMPAKU_AGENT_MODEL=deepseek-flash and KAMPAKU_PLANNER_MODEL=deepseek-flash in run.env before up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s25r1 up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s25r1 seed
```

Without it, `./scripts/runs.sh new s25r1` and the same beats through `./scripts/kampaku` and the suite
document. See the [evals skill](../../.agents/skills/kampaku-evals/SKILL.md) for the full workflow.
