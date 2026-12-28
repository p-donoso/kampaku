# Resume pointer

## Roadmap 03 — 2026-12-28

Platform `4c56155` has the implementation and automated locks. Suite 24's isolated
API probe passed cuts 1–8 with operator-controlled worker results. CLI, web and HTTP
agreed, and retry history remained intact. The chat read timed out. Colibri attempts
for 18 and 19 did not establish complete suite verdicts. See the bounded remeasurement sections in the owning suites.
Issue #5 remains open until fresh suite evidence supports closure of F-003.

## Historical assessment — 2026-12-11

25/25 assessed at the historical revisions below. These verdicts do not establish
fresh coverage for the roadmap 03 changes.

The 2026-12-10/11 re-assessment measured **01–07, 09–14 and 16–25**; suite **08** stays at the `s08r29` 10/10 measured on `0eab347`, at the revision assessed then. Suite **16 is back at 10/10**:
its red lock was a fixture defect (the job claimed `report.md` without writing it), not a product block;
the fixture now writes it (`03599c9`) and the 7 journeys pass. F-252 was closed as *not a product
finding*. The execution/closure path is open, and the remaining suites can be run.

## Current verdicts (measured this window)

| Suite | Verdict | Row / issue |
|---|---|---|
| 01, 07, 09, 14 | **10/10** | — |
| 02 | **10/10 re-assessment** — `s02r41` reads the CLI value | F-244/#202 resolved |
| 03 | **10/10 re-assessment** — `s03r41` nests 3 seats, all covered | F-246/#205,#206 resolved |
| 04 | **10/10 re-assessment** — `s04r41` two boundaries, two records | F-245/#204 resolved |
| 05 | **10/10 re-assessment** — `s05r42` asks on generic, holds clarify, reads state, mobile surfaces | F-243/#199 resolved |
| 06 | **10/10 re-assessment** — `s06r41` clone green, Python profile | F-248/#209, F-249/#210 resolved |
| 10 | **10/10 re-assessment** — `s10r21` plan applied, `todo` | F-250/#211 resolved |
| 11 | **10/10 re-assessment** — `s11r23` report `test (make check)`, closure 2→1→0 | #215 closed; plan operator-applied |
| 12 | **10/10 re-assessment** — `s12r42` 1 record, 0 gates, approve 400 | F-251/#212 resolved |
| 13 | **10/10 re-assessment** — resume+cancel fresh `s13r41` | F-254/#216 resolved |
| 15 | **10/10 re-assessment** — prompts 1–4 measured; F-265 parked on `s15r44` | F-265/#227 resolved |
| 08 | **10/10 execution** on `s08r41` (operator-applied plan); `s08r29` product-authored 10/10 | plan capacity on blacklist |
| 16 | **10/10** | fixture fix `03599c9`; #213 closed |
| 17 | **10/10 re-assessment** — `s17r42` all six (nemotron), `s17r43` p4 (poolside) | prompt note=description `5c26ed5` |
| 18 | **10/10 re-assessment** — A `s18r41`, B `s18r43` asks, C `s18r20` | F-253/#214, F-255/#217 resolved |
| 19 | **10/10 re-assessment** — L `s19l42`, M `s19m42` | F-256/#218, F-260/#222, F-261/#223 all resolved |
| 20 | **10/10 re-assessment** — `s20r42`: contract+test+client leaves `done`, service 2/2, client 3/3, F-266 fixed | F-257/F-256/F-266 resolved; plan operator-applied |
| 21 | **fresh beat 5 clean on `s21r44`** (ledger summary matches diff; fixed F-274 `afacf0e`); beats 1–4 from `s21r43` | F-267–F-269/F-274 resolved; plan operator-applied |
| 22 | **10/10 re-assessment** — beats 4–6 green on `s22r45` (dotenv 18.0.10 + quiet:true, tests 6/6, license report via installed metadata); beats 1–2 `s22r40`, beat 3 `s22r42` | F-259/F-270/F-271/F-272 resolved; F-273 stall observation #235 open non-blocking; plan operator-applied |
| 23 | **10/10** | tag `2eca05a`, clean-clone reproduction, sabotage |
| 24 | **10/10** | cuts 1–6 re-driven; 7–8 unchanged code, `s24r5` |
| 25 | **Not 10/10**. `s25r95` reached beat 7. Beat 6 was answered in the web UI. Go jobs repeatedly hit the 30-iteration limit and attempted out-of-checkout writes. Operator repaired formatting and one Go compile error, then verified `make check` and `make lint`. The Node.js plan exists, but the component and beats 8–14 remain. A peer-review implementation and authorization test were added to the platform, but no independent-review gate was exercised in this run. See suite 25 evidence. | Continue from the blocked Go/Node plan without claiming a clean pass. Confirm tool/provider availability before a fresh candidate. |

No suite is unmeasured. `s08r41` is the fresh execution: the plan was operator-applied (429 / lead session limit) and correctly scoped, both jobs succeeded, both leaves closed, `make check` 6/6. `s08r29` remains the product-authored 10/10 on the same tree.

## Current focus — roadmap 03

Re-measure [18](18-language-agnostic.md), [19](19-brownfield-and-legacy.md) and
[24](24-execution-assurance.md) on fresh isolated data after the latest fixes.
Use the configured model profile and the [empty-instance protocol](00-protocol.md).
Start with `./scripts/runs.sh new s18-roadmap03-next` from the repository root.
Do not run the entire battery for this focus.

## Next, in order

1. Suite 20 execution is half re-driven on `s20r42`: the contract leaf now closes while the aggregate is red, the test leaf makes service tests 2/2, and the client leaf is blocked by a named provider 429 (retry allowed after `a6b655d`). Re-drive the client leaf when provider capacity returns, then suite 21 beats 2–5 and suite 25 beats 5–14.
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
