# Resume pointer — suite 02 regression open, suite 25 blocked at beat 4

Current focus: **F-244** (suite 02, [#202](https://github.com/p-donoso/kampaku/issues/202)),
**F-245** (suite 04, [#204](https://github.com/p-donoso/kampaku/issues/204)) and **F-243** (suite 25,
[#199](https://github.com/p-donoso/kampaku/issues/199)). This session re-measured suite **01** (10/10 on
`s01r12`), suite **02** (binary fail on `s02r20`), suite **04** (binary fail on `s04r20`) and suite **25**
(binary fail at beat 4 on `s25r2`). Suites **03, 05–24** were not re-driven in this window; their last
recorded green verdicts stand, and the battery-wide locks are green (`npm test` 1400 passed / 1
skipped, `npm run test:eval` 54 files / 419 tests, `npm run typecheck`, 2026-12-10).

This file is a navigation pointer; the suite protocol owns its verdict and the evaluation board owns
open gaps. The resolved-model record is [results/MODEL-REGISTRY.md](results/MODEL-REGISTRY.md).

## What is open

- **F-244 / #202 — a chat turn after a CLI mutation reads the previous value.** Suite 02's `s02r20`:
  `kampaku projects update intake-demo --description EVAL-SURFACE-MARKER-3` was followed by a chat turn
  that reported `EVAL-SURFACE-MARKER-2`; the next turn caught up. CLI, REST and web held `…-3` all
  along. Reproduce from `.kampaku/runs/s02r20/logs/{p4,p5}-readback.out` and
  `u3-stale-read.txt`. A fix needs a fresh data dir and a new suite-02 run before the suite can be
  called green (U5).
- **F-243 / #199 — a preview request is delegated as APPLY.** Suite 25's `s25r2` beat 4: the operator
  said *preview only, do not apply*; the front office delegated *"Author and APPLY a plan"*, the lead
  called `submit_intent` seven times and the turn stopped at its budget with no plan. Beats 1–3 hold.
- **#203 — the claim audit calls an observed change an unverified change by the turn.** Non-blocking
  for suite 02; recorded from the same run (`p5-readback`).
- **F-245 / #204 — a bundled non-technical ask records only one boundary.** Suite 04's `s04r20`:
  "write a novel **and a market-research report**" was refused as `creative_writing`; the research
  half was neither refused nor recorded. One ask, one record is the shape suite 12 already paid for.

## First commands

```bash
cd /home/pdonoso/kampaku
gh issue view 202
# reproduce: a fresh suite-02 run, one conversation, then a CLI mutation and one chat turn
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py new s02r21 --suite 02 \
  --project intake-demo --fixture file:///home/pdonoso/kampaku-projects/s02r21/intake-demo
# pin KAMPAKU_AGENT_MODEL / KAMPAKU_PLANNER_MODEL to auto:smartest in run.env before up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s02r21 up
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s02r21 seed
```

## Model note

The `auto:smartest` alias resolved a different upstream on almost every call. The planning calls
(~20 k tokens) did not answer inside 120 s or 300 s on `nvidia/nemotron-3-ultra-550b-a55b`, and
`z-ai/glm-5.3-flash` stalled on the suite-25 planning context. Both are recorded with their scope in
[MODEL-REGISTRY.md](results/MODEL-REGISTRY.md); neither is a product row. `deepseek-flash` is disabled
by operator policy and was not used after the switch.

## Runner

With the local `suite-loop` harness (`~/openwebui/.agents/skills/suite-loop/`):

```bash
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 02
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py --run s02r21 status
```

Without it, `./scripts/runs.sh new s02r21` and the same beats through `./scripts/kampaku` and the
suite document. See the [evals skill](../../.agents/skills/kampaku-evals/SKILL.md) for the full workflow.
