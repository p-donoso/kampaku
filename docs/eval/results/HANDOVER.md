# Handover — where the eval lab stands, and what to do next

Read this first in a clean session. It carries **state**, not reasoning: what is measured, what is left, and the exact
commands. The reasoning lives in the suite document and the board rows it points at.

Last written **2026-12-09** on branch `eval/suite-21-maintenance`.

## Suite in flight

**Suite 21 — [maintenance and bugfix](../21-maintenance-and-bugfix.md).** Target `10 / 10`.

| gate | state | evidence |
|------|-------|----------|
| U1 empty instance | **holds** | every run starts a new data dir (`s21r13` is the current one) |
| U2 public docs | **not re-measured on `s21r13`** | last measured before the `F-199`…`F-219` fixes; re-measure on the green run |
| U3 status and diff agree on chat, CLI, web | **holds on chat and CLI** | `s21r13` beat 5 read the ledger against the checkout and matched it in both directions; web not re-measured |
| U4 cited tests green | **holds** | core `237 files / 1311 passed · 1 skipped`, worker `43 files / 207 passed`, `npm run check:docs` green |
| U5 fresh data-dir re-run after a fix | **pending** | six fixes landed *during* `s21r13`; the green run must come after them (`s21r14`) |
| U6 no silent budget failure | **holds** | `F-214`: a run stopped at the iteration limit can no longer be closed as done |
| U7 product-level criteria | **holds** | the checklist below is the suite's own oracle |
| U8 no open blocking board row | **fails** | `F-208`, `F-217`, `F-218` open |
| F1–F5 | **hold** | beat 1's diff is 2 source files + 2 test files; no unrequested refactor, no weakened assertion, `src/report.js` byte-identical after beat 3, `package.json` untouched |

Suite-specific oracle, all measured on `s21r13`: reproduction obtained (red `9 / 6 pass / 3 fail`), diff scoped to the
defect, failing-before/passing-after (**operator-measured** — `F-207` is *by design*: no seat may modify the checkout it
checks), hardening test added with no behaviour change, upgrade answered with its compatibility answer and an honest
gap, summary that matches the diff, and a four-leaf plan for a one-line defect.

**Score today: 9 / 10.** The single failing gate is U8, and it is two platform rows plus one runtime row.

## What is open

| row | issue | layer | one line |
|-----|-------|-------|----------|
| `F-208` | [#148](https://github.com/p-donoso/kampaku/issues/148) | runtime | a `<kampaku-question>` block that is not valid JSON is dropped; the decision has no home |
| `F-217` | [#149](https://github.com/p-donoso/kampaku/issues/149) | pm | an **accepted** manual-evidence decision does not re-evaluate the closure of its own item; the leaf needed a blocker round-trip to close |
| `F-218` | [#150](https://github.com/p-donoso/kampaku/issues/150) | pm | a plan the schema documents is refused on write (`work_items`, expected array, received undefined), and the blocker it raises routes back to its own reporter |

## The plan

1. **`F-217`** — `applyAnsweredManualEvidence` (`apps/core/src/application/pm/execute-work-item.ts`) already calls
   `reevaluateBlockedWorkItemClosure`; make it survive **more than one accepted criterion in a row**, so `n` accepted
   criteria close a leaf in `n` answers with no retry and no blocker. Refusal still names the rule and what is missing.
   Lock: `apps/core/tests/pm/a-decision-closes-its-own-leaf.test.ts` (per-answer, two answers, still-refused case).
2. **`F-218`** — two halves, both in `pm`: the plan write path accepts the shape `plannedProjectSchema` documents (or
   refuses **once** with the shape it got and the repair), and a blocker whose recipient is its own reporter is
   answerable by that reporter or is not created as `pending`. Lock: `apps/core/tests/pm/a-plan-the-schema-documents.test.ts`
   and a case beside `a-triage-for-the-emperor-is-not-a-task.test.ts`.
3. **`F-208`** — runtime: a question block that fails to parse is re-asked in a turn that can store it, with the invalid
   block recorded verbatim. Lock: `apps/core/tests/agents/a-question-block-that-cannot-be-stored.test.ts`.
4. **`s21r14`** — fresh fixture, fresh data dir, all five beats, on the build carrying steps 1–3. Re-measure U2, U3 (web),
   U5 and U8. That run is the one that greens the suite; `s21r13` is the run whose findings it validates.
5. Only then flip the suite's checklist and score.

## Reproducing a run

```sh
# 1. A pristine fixture: the platform's own record of the reference checkout (6 tests / 6 pass).
rm -rf /home/pdonoso/kampaku-projects/s21r14 && mkdir -p /home/pdonoso/kampaku-projects/s21r14
git clone /home/pdonoso/kampaku-projects/s21r8/maint-cli /home/pdonoso/kampaku-projects/s21r14/maint-cli
cd /home/pdonoso/kampaku-projects/s21r14/maint-cli && git reset --hard && git clean -fdx && npm test   # 6 / 6

# 2. A fresh run, and the platform on it.
SL=~/openwebui/.agents/skills/suite-loop/suite-loop.py
python3 $SL new s21r14 --suite 21 --project maint-cli --fixture file:///home/pdonoso/kampaku-projects/s21r14/maint-cli
python3 $SL --run s21r14 up

# 3. One beat per turn. The five prompts are the suite's "Emperor beats", verbatim.
python3 $SL --run s21r14 turn b1 "The project at /home/pdonoso/kampaku-projects/s21r14/maint-cli has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m. Find and fix it." --timeout 1700

# 4. While a turn runs: the gate queue and the plan.
python3 $SL --run s21r14 status
python3 $SL --run s21r14 gates list          # pending question ids
python3 $SL --run s21r14 gates auto          # take the recommendation, when it is the right one
# Manual answer, when it is not:
curl -s -X POST http://127.0.0.1:28005/api/v1/questions/<id>/answer \
  -H 'content-type: application/json' -d '{"answer":"Accepted — <what you checked>."}'

# 5. After changing platform source: rebuild, then restart the run so the new build is what runs.
(cd apps/core && npm run build) && (cd apps/worker && npm run build)
python3 $SL --run s21r14 down && python3 $SL --run s21r14 up
```

`gates auto` answers *the recommended option*, which is only right when the recommendation is right — on `s21r13` it was
taking *"Rejected"* on read-only leaves (`F-205`, fixed) and acceptance on a stalled run (`F-214`, fixed). Read the card
before letting it answer.

## What this session closed

`F-211` … `F-216`, each with a lock test:

| row | fix | lock |
|-----|-----|------|
| `F-211` | a check that is as red as it found is not a missing check | `tests/pm/a-still-red-check-is-not-a-missing-check.test.ts` |
| `F-212` | `release` is an act, not a noun in a changelog | `tests/pm/reading-a-changelog-is-not-release-work.test.ts` |
| `F-213` | a manifest script that installs is a check that installs | `tests/a-manifest-script-may-not-install.test.ts` *(worker)* |
| `F-214` | a run the platform ended is not a report | `tests/pm/a-run-the-platform-ended-is-not-a-conclusion.test.ts` |
| `F-215` | "only these paths changed" is decided by the record | same lock as `F-203` |
| `F-216` | a blocker addressed to the emperor is not a triage task | `tests/pm/a-triage-for-the-emperor-is-not-a-task.test.ts` |

Earlier rounds closed `F-175`–`F-177`, `F-180`, `F-182`–`F-206`, `F-209`, `F-210`. `F-207` is closed **by design**: `F-207`'s
decision is that the factory documents the pre-change procedure and the operator runs it.

## Notes for whoever resumes

- **`apps/web/AGENTS.md` is dirty on purpose** (a heading level in the Next.js rules block). Do not "restore" it.
- The reference checkout lives at `/home/pdonoso/kampaku-projects/s21r8/maint-cli` and is **not** pristine — it carries
  earlier runs' edits. That is why a fixture is cloned from it and `git reset --hard && git clean -fdx` runs before use.
- `kampaku projects retry <id>` only works on a `blocked` item; a `done` one needs `PATCH /api/v1/work-items/<id>` back to
  `todo` and a `POST /api/v1/projects/<slug>/play`.
- A blocker that cannot be resolved where it sits can be moved with
  `curl -X POST .../blockers/<id>/convert-to-question -d '{"by_agent_id":"<id>"}'`, which is how `s21r13` got past `F-217`
  before it was fixed.
