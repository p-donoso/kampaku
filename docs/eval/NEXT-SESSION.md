# Resume pointer — 16/25 re-assessed; execution line open, four old suites remain

The 2026-12-10/11 re-assessment measured **01–07, 09–14, 16–18 and 25**. Suite **16 is back at 10/10**:
its red lock was a fixture defect (the job claimed `report.md` without writing it), not a product block;
the fixture now writes it (`03599c9`) and the 7 journeys pass. F-252 was closed as *not a product
finding*. The execution/closure path is therefore **open**, and the remaining old suites can be run.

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
| 18 | fail, A pytest AC and B invented npm | F-253 / #214, F-255 / #217 |
| 25 | fail beat 4: preview, no gate | F-243 / #199, F-247 / #208 |

Not re-run: **08** (`s08r29`, 2026-12-10, same tree; only a test fixture changed since) and **15**
(`s15r2` + `f131r1`, 2026-12-10; contract unchanged). **19–24** were blocked on the false F-252 and have
not been re-driven; their last green runs are `s19r33`, `s20r7`, `s21r18`, `s22r12`, `s23r5`, `s24r5`.

## Next, in order

1. Re-run **19, 20, 21, 22, 23, 24** on fresh data dirs, one at a time, against the current tree. The
   closure path now works: suite 11's `s11r20` reopened and re-closed a leaf through
   `kampaku projects verify` with no new job.
2. While doing so, keep the two open execution findings in view:
   - **F-250 / #211** — the plan writes `make check` and a job records the check as `test`; the
     completion report conflates them. The validator should accept the checkout's declared `check`
     target and a report should not name a different command as its proof.
   - **F-254 / #216** — an untracked fixture that predates a job is attributed to it and blocks the leaf
     `files_changed_out_of_scope`; attribute by the job's own writes.
3. The seed still has no initial commit (**F-248 / #209**); suite 23 cannot ship from an empty clone
   until `repo-bootstrap` commits what it wrote.
4. F-244 (stale chat read), F-251 (refusal record), F-245/F-246/F-253/F-255 as capacity allows.

## Operator lesson (harness)

`suite-loop.py gates answer` arms a **checkbox**; `single_choice` gates render **radios**. The product UI
is answerable (select the radio, press Answer); `gates auto` is the other path. Record it in the
suite-loop skill when touched.

## Commands

```bash
cd /home/pdonoso/kampaku
gh issue view 211
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 19
# one suite at a time, fresh data dir + fixture, pin a safe model id
```

The model registry, including the paid-fallback warning for `auto:smartest`, is
[results/MODEL-REGISTRY.md](results/MODEL-REGISTRY.md).
