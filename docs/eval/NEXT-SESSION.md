# Resume pointer — 18/25 re-assessed; 22–24 remain

The 2026-12-10/11 re-assessment measured **01–07, 09–14, 16–21 and 25**. Suite **16 is back at 10/10**:
its red lock was a fixture defect (the job claimed `report.md` without writing it), not a product block;
the fixture now writes it (`03599c9`) and the 7 journeys pass. F-252 was closed as *not a product
finding*. The execution/closure path is open, and the remaining suites can be run.

## Current verdicts (measured this window)

| Suite | Verdict | Row / issue |
|---|---|---|
| 01, 07, 09, 14 | **10/10** | — |
| 02 | fail, stale chat read | F-244 / #202 |
| 03 | fail, flat staffing + QA defaults | F-246 / #205, #206 |
| 04 | fail, bundled refusal | F-245 / #204 |
| 05 | fail, clarify re-dispatched | F-243 / #199 |
| 06 | fail, no seed commit + neutral Python | F-248 / #209, F-249 / #210 |
| 10 | fail, plan not buildable | F-250 / #211 |
| 11 | fail, report misnames the check | F-250 / #211; duplicate gates #215 |
| 12 | fail, refusal not a record | F-251 / #212 |
| 13 | fail, resume blocked by attribution | F-254 / #216 |
| 16 | **10/10** | fixture fix `03599c9`; #213 closed |
| 17 | not 10 (F2): B 6/6, A fails p4 | model scope |
| 18 | fail, A pytest AC and B invented npm; C passes | F-253 / #214, F-255 / #217 |
| 19 | fail L, repair deadlock | F-256 / #218 |
| 20 | fail, approval scope + cross-repo deadlock | F-256 / #218, F-257 / #219 |
| 21 | fail beat 1, six-item plan | F-258 / #220 |
| 25 | fail beat 4: preview, no gate | F-243 / #199, F-247 / #208 |

Not re-run: **08** (`s08r29`, 2026-12-10, same tree; only a test fixture changed since) and **15**
(`s15r2` + `f131r1`, 2026-12-10; contract unchanged). **22–24** remain; their last green runs are
`s22r12`, `s23r5`, `s24r5` (2026-12-10).

## Next, in order

1. Re-run **22, 23, 24** on fresh data dirs, one at a time, against the current tree. The closure path
   works: suite 11's `s11r20` reopened and re-closed a leaf through `kampaku projects verify` with no
   new job.
   - **22 (dependencies):** the `maint-cli` baseline must already carry suite 21's `1h30m` fix (the
     `s22r7` copy still throws); apply that fixture fix or use a post-21 copy, then run the six beats.
   - **23 (shipment):** the seed still has no initial commit (**F-248 / #209**); use a fixture that is
     an existing git repository with commits, or fix the bootstrap first.
2. Keep the open execution findings in view:
   - **F-250 / #211** — the plan writes `make check` and a job records the check as `test`; the
     completion report conflates them.
   - **F-254 / #216** — an untracked fixture that predates a job is attributed to it and blocks the leaf
     `files_changed_out_of_scope`.
   - **F-256 / #218** — a repair leaf is failed on the aggregate check for its sibling's still-red
     defect; the dependent leaf cannot run.
   - **F-257 / #219** — a cross-repo approval names only the service.
   - **F-258 / #220** — a one-line fix gets a six-item plan with a bug report in the checkout.
3. F-244 (stale chat read), F-251 (refusal record), F-245/F-246/F-253/F-255 as capacity allows.

## Operator lesson (harness)

`suite-loop.py gates answer` arms a **checkbox**; `single_choice` gates render **radios**. The product UI
is answerable (select the radio, press Answer); `gates auto` is the other path. Record it in the
suite-loop skill when touched.

## Commands

```bash
cd /home/pdonoso/kampaku
gh issue view 211
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 22
# one suite at a time, fresh data dir + fixture, pin a safe model id
```

The model registry, including the paid-fallback warning for `auto:smartest`, is
[results/MODEL-REGISTRY.md](results/MODEL-REGISTRY.md).
