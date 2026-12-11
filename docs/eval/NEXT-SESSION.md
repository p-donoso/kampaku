# Resume pointer — 25/25 assessed; 01/07/08/09/10/13/14/16/19/23/24 green; 15 has F-265 open

The 2026-12-10/11 re-assessment measured **01–07, 09–14 and 16–25**; suite **08** stays at the `s08r29` 10/10 measured on `0eab347`, and `git diff 0eab347..HEAD -- apps/core/src apps/worker/src apps/web/src packages/contracts` is empty, so no product change has landed since. Suite **16 is back at 10/10**:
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
| 10 | **10/10 re-assessment** — `s10r21` plan applied, `todo` | F-250/#211 resolved |
| 11 | fail, report misnames the check | F-250 / #211; duplicate gates #215 |
| 12 | fail, refusal not a record | F-251 / #212 |
| 13 | **10/10 re-assessment** — resume+cancel fresh `s13r41` | F-254/#216 resolved |
| 15 | F-262/263/264 resolved; docs half published without a park | F-265 / #227 |
| 08 | **10/10 execution** on `s08r41` (operator-applied plan); `s08r29` product-authored 10/10 | plan capacity on blacklist |
| 16 | **10/10** | fixture fix `03599c9`; #213 closed |
| 17 | not 10 (F2): B 6/6, A fails p4 | model scope |
| 18 | fail, A pytest AC and B invented npm; C passes | F-253 / #214, F-255 / #217 |
| 19 | **10/10 re-assessment** — L `s19l42`, M `s19m42` | F-256/#218, F-260/#222, F-261/#223 all resolved |
| 20 | fail, approval scope + cross-repo deadlock | F-256 / #218, F-257 / #219 |
| 21 | fail beat 1, six-item plan | F-258 / #220 |
| 22 | fail beat 3, invented registry versions | F-259 / #221 |
| 23 | **10/10** | tag `2eca05a`, clean-clone reproduction, sabotage |
| 24 | **10/10** | cuts 1–6 re-driven; 7–8 unchanged code, `s24r5` |
| 25 | fail beat 4: preview, no gate | F-243 / #199, F-247 / #208 |

No suite is unmeasured. `s08r41` is the fresh execution: the plan was operator-applied (429 / lead session limit) and correctly scoped, both jobs succeeded, both leaves closed, `make check` 6/6. `s08r29` remains the product-authored 10/10 on the same tree.

## Next, in order

1. Fix F-265: a request about one project must not cause a documentation write on another project without a scope request and its approval (the `kampaku-manager` delegation published a platform page on `s15r43`). Then re-drive suite 15 prompt 1. F-250 is resolved on `s10r21` (one leaf applied with `make check`, `todo`); F-262/F-263/F-264 are fixed on `s15r42`.
2. Keep the open execution findings in view:
   - **F-250 / #211** — fixed in `f697bbc` (the verifiable-criterion gate accepts the runner vocabulary;
     lock red→15/15). The fresh `s10r21` run reached the parked question and then hit provider 429 on the
     planning turn; re-run that turn when keys are back, then rescore suite 10.
   - **F-254 / #216** — an untracked fixture that predates a job is attributed to it and blocks the leaf
     `files_changed_out_of_scope`.
   - **F-256 / #218** — **resolved** (`22f3470` dispatch + `bb69a9f` closure; `s19l42` L green).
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
python3 ~/openwebui/.agents/skills/suite-loop/suite-loop.py blockers --suite 19
# one suite at a time, fresh data dir + fixture, pin a safe model id
```

The model registry, including the paid-fallback warning for `auto:smartest`, is
[results/MODEL-REGISTRY.md](results/MODEL-REGISTRY.md).
