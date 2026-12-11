# Resume pointer — battery re-assessed; four blockers stop the execution line

This session re-assessed the battery on `eval/suite-25-factory-arc` (pushed at `3169d32` and the
follow-up docs commit). It did **not** produce a green battery. The execution/closure line is stopped
by four measured product defects, and the suites that depend on it are marked **blocked**, not passed.

## Verdicts measured in this window (2026-12-10/11)

| Suite | Verdict | Evidence |
|---|---|---|
| 01 | **10/10** | `s01r12` |
| 02 | fail, U3 | `s02r20`; F-244 / #202 |
| 03 | fail, staffing | `s03r20`; F-246 / #205, #206 |
| 04 | fail, bundled refusal | `s04r20`; F-245 / #204 |
| 05 | fail, clarify re-dispatched | `s05r20`; F-243 / #199 |
| 06 | fail, uncommitted seed + neutral Python | `s06r20`; F-248 / #209, F-249 / #210 |
| 07 | **10/10** | `s07r20` |
| 09 | **10/10** | `s09r20` |
| 10 | fail, plan not buildable | `s10r20`; F-250 / #211 |
| 12 | fail, refusal not a record | `s12r20`; F-251 / #212 |
| 14 | **10/10** (caveat: direct-tool half from the lock) | `s14r20` |
| 16 | fail, journey 7 lock red | `npx playwright test e2e/eval-operator-journeys.spec.ts`; F-252 / #213 |
| 17 | not 10 (F2): endpoint B 6/6, endpoint A fails prompt 4 | `s17r20a` (poolside), `s17r20b` (nemotron) |
| 18 | fail, scenario A only | `s18r20`; F-253 / #214 |
| 25 | fail at beat 4: six-leaf preview, no gate | `s25r2`; F-243 / #199, F-247 / #208 |

## Blocked, not re-run (dependency rule)

- **08, 11, 13, 19–24** — the execution/closure path they measure leaves a succeeded job's leaf
  `blocked` (F-252). Their docs carry a *Re-assessment 2026-12-10* note with the last green run.
- **15** — last measured 2026-12-10 (`s15r2` + `f131r1`), contract unchanged; not re-driven.

## First fixes, in order

1. **F-252 / #213 — a succeeded job does not close its leaf.** Reproduce with suite 16's journey 7:
   `cd apps/web && npx playwright test e2e/eval-operator-journeys.spec.ts --reporter=line`. It leaves
   the item `blocked` after a `succeeded` result with `checkResults: {test:true}` and
   `subject: "make check"`. This is the widest blocker (08, 11, 13, 16, 19–24).
2. **F-250 / #211 — plan validation rejects the checkout's only check (`make check`).** Suite 10's lead
   names it; the plan then retries `submit_intent` until the budget. Same shape as the 05/25 loops.
3. **F-248 / #209 — the seed has no initial commit.** A stranger's clone is empty; suite 23 cannot ship
   from it. `application/pm/repo-bootstrap.ts` writes the files but never commits.
4. **F-244 / #202 (stale chat read), F-251 / #212 (refusal record), F-245 / #204, F-246, F-253.**
5. After each fix: fresh data dir, a new run id, the suite's own locks, and only then a verdict.

## Operator lesson (harness, not product)

`suite-loop.py gates answer` arms a **checkbox**; a `single_choice` gate renders **radios**, so the
command fails with *"could not arm the option in the UI"*. The product UI is answerable: select the
radio and press Answer (the suite-10 and suite-12 runs did this with Playwright). `gates auto` is the
other path. Record the fix in the suite-loop skill when the harness is next touched.

## Runner

```bash
cd /home/pdonoso/kampaku
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 10
gh issue view 213
cd apps/web && npx playwright test e2e/eval-operator-journeys.spec.ts --reporter=line
```

The model registry, including the paid-fallback warning for `auto:smartest`, is
[results/MODEL-REGISTRY.md](results/MODEL-REGISTRY.md).
