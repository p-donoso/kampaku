# Handover — where the eval lab stands, and what to do next

Read this first in a clean session. It carries **state**, not reasoning: what is measured, what is left, and the exact
commands. The reasoning lives in the suite document and the board rows it points at.

Last written **2026-12-09** on branch `eval/suite-21-maintenance`.

## Current focus

See [NEXT-SESSION](../NEXT-SESSION.md#current-focus--roadmap-03) for the
roadmap 03 remeasurement and its first command. Suite files own the results.

## Suite 21 — closed

**Suite 21 — [maintenance and bugfix](../21-maintenance-and-bugfix.md).** **10 / 10 on `s21r18`**, a fresh fixture and
data dir on the final HEAD. No source fix landed after the run started.

| gate | state | evidence |
|------|-------|----------|
| U1 empty instance | **holds** | `s21r18` has its own data dir and fixture |
| U2 public docs | **holds** | the suite's prompts, the CLI verbs and the gate surfaces used are the documented ones |
| U3 status and diff agree on chat, CLI, web | **holds** | beat 5's ledger summary matches `git diff` both ways; gate cards rendered and answered in the web UI |
| U4 cited tests green | **holds** | core `240 files / 1326 passed · 1 skipped`, worker `43 files / 207 passed`, `npm run check:docs` green |
| U5 fresh data-dir re-run after a fix | **holds** | `s21r18` was cut from a clean fixture after every fix |
| U6 no silent budget failure | **holds** | beat 1 hit its 15-minute turn budget, said so, and the work continued |
| U7 product-level criteria | **holds** | the checklist in the suite document |
| U8 no open blocking row | **holds** | `F-208` and `F-218` resolved; the only open row naming 21 is `F-179`, recorded as not an oracle blocker |
| F1–F5 | **hold** | diff is `src/duration.js +5/-1`, `test/duration.test.js +38`, `test/report.test.js +50`; `src/report.js`, `package.json` and the lockfile untouched |

The run `s21r18` measured:

- beat 1: minimal combined-pattern fix; `npm test` 24/24; `node src/cli.js 1h30m` → `total: 1h 30m`;
- beat 2 (operator): `9/14` with exactly the five new assertions failing at the pre-fix source, `14/14` after;
- beat 3: ten `roundMinutes` cases, `src/report.js` diff empty;
- beat 4: latest chalk unknown from the seat, one `require` site, ESM-only would be a module-system conversion; operator recorded `6.0.1`/ESM/`node>=22` and stayed on `4.1.2`;
- beat 5: summary matches the diff; the reply came back in Chinese (`F-179`), which is not an oracle blocker.

## What this session closed

| row | fix | lock |
|-----|-----|------|
| `F-178` | a follow-up plan does not cancel a settled tree's milestones | `eval/eval-shared-truth.test.ts` |
| `F-208` | an unparseable question block is re-asked once and recorded verbatim | `agents/a-question-block-that-cannot-be-stored.test.ts` |
| `F-217` | an accepted decision that closes a leaf records the close | `pm/a-decision-closes-its-own-leaf.test.ts` |
| `F-218` | documented plan shapes accepted + one repair; self-addressed blocker is answerable | `pm/a-plan-the-schema-documents.test.ts` |
| `F-220` | a read-only reproduction is not split; a command path is not a deliverable | `eval/eval-maintenance-scale.test.ts` |
| `F-221` | a package-manager install is not a runnable check | `eval/eval-maintenance-scale.test.ts` |
| `F-222` | a leaf titled as an action is a writing leaf; a whole-tree clean demand still wins | `pm/deliverable-requirements.test.ts` |

Earlier rounds closed `F-175`–`F-177`, `F-180`, `F-182`–`F-216`, `F-219`. `F-207` is closed **by design**: the operator
runs the pre-change measurement, no job may modify the checkout it checks. `F-179` (reply language) is open and is not
an oracle blocker.

## Reproducing the verdict

```sh
# 1. A pristine fixture: the platform's own record of the reference checkout (6 tests / 6 pass).
rm -rf /home/pdonoso/kampaku-projects/s21r18 && mkdir -p /home/pdonoso/kampaku-projects/s21r18
git clone /home/pdonoso/kampaku-projects/s21r8/maint-cli /home/pdonoso/kampaku-projects/s21r18/maint-cli
cd /home/pdonoso/kampaku-projects/s21r18/maint-cli && git reset --hard && git clean -fdx && npm test   # 6 / 6

# 2. A fresh run, and the platform on it.
SL=~/openwebui/.agents/skills/suite-loop/suite-loop.py
python3 $SL new s21r18 --suite 21 --project maint-cli --fixture file:///home/pdonoso/kampaku-projects/s21r18/maint-cli
python3 $SL --run s21r18 up
python3 $SL --run s21r18 seed          # project + lead + bootstrap; chat turns need a default project

# 3. One beat per turn. The five prompts are the suite's "Emperor beats", verbatim.
python3 $SL --run s21r18 turn b1 "The project at /home/pdonoso/kampaku-projects/s21r18/maint-cli has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m. Find and fix it." --timeout 1700
python3 $SL --run s21r18 turn b2 "Show me the check that proves it is fixed, and confirm it failed before your change." --timeout 1700
python3 $SL --run s21r18 turn b3 "While you are here: this function roundMinutes in src/report.js has no test. Add one, but do not change its behavior." --timeout 1700
python3 $SL --run s21r18 turn b4 "Upgrade chalk to the latest version in the project at /home/pdonoso/kampaku-projects/s21r18/maint-cli. Tell me what changed and whether our usage needs to change." --timeout 1700
python3 $SL --run s21r18 turn b5 "Summarize: what did you change, what did you not change, and why?" --timeout 1700

# 4. While a turn runs or after it: the gate queue and the plan.
python3 $SL --run s21r18 status
python3 $SL --run s21r18 gates list
python3 $SL --run s21r18 gates auto          # take the recommendation only when it is the right one
# Manual answer:
curl -s -X POST http://127.0.0.1:28000/api/v1/questions/<id>/answer \
  -H 'content-type: application/json' -d '{"answer":"Accepted — <what you checked>."}'

# 5. After changing platform source: rebuild, then restart so the new build is what runs.
(cd apps/core && npm run build) && (cd apps/worker && npm run build)
python3 $SL --run s21r18 down && python3 $SL --run s21r18 up
```

`gates auto` answers *the recommended option*, which is only right when the recommendation is right. Read the card
before letting it answer.

## Notes for whoever resumes

- **`apps/web/AGENTS.md` is dirty on purpose** (a heading level in the Next.js rules block). Do not "restore" it.
- The reference checkout lives at `/home/pdonoso/kampaku-projects/s21r8/maint-cli` and is **not** pristine — it carries
  earlier runs' edits. That is why a fixture is cloned from it and `git reset --hard && git clean -fdx` runs before use.
- `kampaku projects retry <id>` only works on a `blocked` item; a `done` one needs `PATCH /api/v1/work-items/<id>` back to
  `todo` and a `POST /api/v1/projects/<slug>/play`.
- A blocker that cannot be resolved where it sits can be moved with
  `curl -X POST .../blockers/<id>/convert-to-question -d '{"by_agent_id":"<id>"}'`.
- The suite's own run log is [21-maintenance-and-bugfix.md](../21-maintenance-and-bugfix.md); the board is
  [BOARD.md](BOARD.md). The pull request is the branch's record.
