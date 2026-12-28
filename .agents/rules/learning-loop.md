# Close the loop: measure, introspect, record

A run is not finished when its verdict is written down. It is finished when **what the run taught**
has a home in the artifact that owns it, and the next person can act on it without replaying the
transcript. This rule is the repository's learning loop; it applies to every evaluation suite, every
capability probe, every production incident, and every pull request that changes behavior.

The failure it prevents is the one that costs a battery its reruns: a fix that lived only in a chat
turn, a lesson that lived only in one operator's head, or a suite doc that still describes the
behavior the run just disproved.

## When it applies

- After every suite run, including a failing or interrupted one.
- After every capability probe or incident investigation.
- Before a board row is called resolved, a suite is called green, or a PR is merged.
- When a run changes how the lab **measures**, not only what it measured.

## The four questions

Answer these from the transcript and the stores, never from memory:

1. **What did I measure, and what did the product actually do?** Quote the command, the exit code, the
   path, the page, or the gate. "It worked" is not a measurement.
2. **What is the causal gap, and at which layer?** Product code, prompt, tool grant, test, docs, skill,
   harness, environment, or an operator decision taken by proxy.
3. **Which artifact now contradicts the measurement?** Update that artifact in the same change: suite
   file, board row and issue, `LEARNINGS.md`, a skill, a rule, a product doc, an ADR. A lesson with no
   owner is a lesson that will be lost.
4. **What would a stranger hit next?** Write the next-session prompt from the durable record, not from
   the conversation. The next operator starts cold.

## Where the learning goes

| Learning | Owner |
|---|---|
| The suite's verdict, checklist, run log, and selected evidence | The suite file in `docs/eval/` |
| A blocking product gap | A `BOARD.md` row **and** its GitHub issue; an open row links an issue |
| A fix that closes a row | The row's `resolved` status, the commit, the lock that proves it, and the fresh run that measured it |
| A deferred elevation that is not blocking | `docs/eval/results/LEARNINGS.md` |
| A change to the measurement protocol | `docs/eval/00-protocol.md` or the capability-probe protocol |
| An operator workflow that moved or was missing | The owning `.agents/skills/<name>/SKILL.md` |
| A repository invariant that must hold for every change | A `.agents/rules/*.md` file, indexed in `.agents/README.md` |
| Product behavior or authority | The suite, its lock, and an ADR or product document |
| The raw turn log, gate answers, and reproduction output | `.kampaku/runs/<run-id>/logs/`; promote only selected conclusions |

Do not create a second status ledger. The suite file owns its verdict; the board owns open gaps; the
issue owns an open row's detail; the commit and the lock own a resolved row's detail.

## Rules of evidence

- **A claim about behavior needs a command or a transcript.** A reply that says a check passed is not
  the check. A clean-clone reproduction is evidence; a remembered one is not.
- **A lock that has never failed is not a lock.** For a fix, record the red observation: the failing
  case before the fix, or a scratch copy with only the source reverted. A test added after the fact
  still needs a red run against the pre-fix revision.
- **A host-only green is not a green.** Mirror the ambient state CI runs in: git identity, environment
  variables, ports, locale, timezone, network. Suite 23's `s23r4` passed on the host and failed in CI
  because `git tag -a` needs a tagger identity; the fix set the tagger in the product and locked it
  with `GIT_CONFIG_GLOBAL=/dev/null`.
- **An interrupted run is a run with a fact.** If the environment restarts, record the interruption,
  restart the stack on the **same** run and data dir, and re-send the unfinished beat. Do not count a
  killed turn as a product result, and do not reuse the data dir for a different verdict.
- **A green run comes after the last fix.** A fix that lands while the run is in flight makes the run
  `mixed-commit`; re-run on a fresh fixture and data dir. A CI-only fix is still a product fix.
- **A post-shipment decision is future, not part of the snapshot.** A version is the commit the
  reference names. A decision or fix taken after its `createdAt` is not in it; say so.
- **A version reference is what resolves.** A manifest string is a label. A tag, commit SHA, release
  id, or artifact hash is a version. A clone command names the short tag git accepts, not only
  `refs/tags/...`.
- **An advertised input is not a verified command.** A shipment's evidence covers what it actually
  ran. If the docs advertise a form the evidence never exercised, the report says that; the clean
  reproduction is the half that finds it.
- **A claim audit and a question block are not the product.** A `<kampaku-question>` payload is
  protocol, not a held capability; a command result read from a shipment record is evidence, not an
  invention. When the audit is wrong, fix the audit or the prompt, not the record.
- **Do not weaken a test, delete a row, or edit a suite's oracle to match today's weak behavior.** If
  the intended promise changed, supersede the decision with an ADR and re-score.

## Introspection prompts

Ask these before closing. They are cheap, and each one has already caught a defect in this lab:

- Which assumption did the run falsify? The one I did not know I was making is the one worth writing.
- Which two surfaces disagreed, and which one did the operator actually read?
- Which doc, skill, or rule now says something the run disproved? Search the old spelling before
  finishing: `rg -n "<old command, path, or claim>" .agents docs README.md`.
- Which test would fail if this regressed? If none, the promise is manual-only and caps at 9.
- What did I do by hand that the product should do? A manual step that a suite depends on is a product
  gap or an operator decision, never a hidden prerequisite.
- Which decision did I take by proxy for the emperor, and where is its reason recorded?
- What is the next suite's first command, and is it written in `NEXT-SESSION.md`?

## Closeout

Before declaring a suite green, a row resolved, or a PR merge-ready:

1. Update the suite file: Status, Run log, Result, Evidence, checklist, and the **Automated tests**
   table.
2. Update `BOARD.md` in product language; open rows link an issue, resolved rows cite the commit and
   the lock. Keep the row budget and the board budget.
3. Add the deferred or generalizable lesson to `LEARNINGS.md`, or the owning skill/rule/doc when it is
   not a deferred elevation. Update the guidance in the same change as the behavior.
4. Update `docs/eval/NEXT-SESSION.md` with the next focus and the exact first command.
5. Re-run the cited tests in the same commit window, plus the earlier green suites' locks when the
   change can affect them.
6. Run `npm run check:docs` after any guidance change; it verifies links, rule/skill indexes, and the
   board budget, but not that the lesson's owner is the right one. That judgment is this rule.

A suite may still close at 10 with a recorded non-blocking observation, but only when the observation
is in Evidence or a follow-up owner and does not contradict a gate. Silence is not a disposition.
