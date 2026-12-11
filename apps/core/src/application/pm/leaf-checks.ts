/**
 * @module application/pm/leaf-checks
 *
 * **A leaf is asked to prove what it owns, and the plan's gate proves the whole.**
 *
 * Why this module exists, and it is the second half of the same measurement. A repository whose only check is one
 * runner usually has several checks *inside* it: suite 19's legacy checkout's `run-tests.sh` loops
 * `checks/test_*.py` with `PYTHONPATH=src python3` and does nothing else, so that repository declares one check per
 * script. The platform collapsed them all into the single name `test`.
 *
 * Measured live on run `s19r7`, on a plan with two independent one-line repairs and a verification leaf:
 *
 * - the first repair leaf's criterion named its own proof, `PYTHONPATH=src python3 checks/test_parse.py`, which is
 *   the file the runner enumerates;
 * - the job's required check resolved to the whole `./run-tests.sh`, which still fails on the *other* defect;
 * - the job wrote the correct fix and **failed** `WORKER_CHECKS_INCOMPLETE` for a defect it had nothing to do with;
 * - the item went `blocked` and was re-dispatched, and the re-dispatch failed `WORKER_NO_DELIVERABLES` because the
 *   fix was already on disk. Two failures on one leaf, for a repair that was right.
 *
 * So the rule this module encodes: **when a leaf's criteria name a check that is a member of the repository's
 * runner, that member is the leaf's proof, and the aggregate is not required of it.** The aggregate is the plan's
 * gate, and the plan's verification leaf names it alone — which is also what ordering the verification leaf last
 * means. A leaf that names no member keeps exactly today's behaviour.
 *
 * Evidence only: a member only exists when the runner enumerates an executable file (`declared-checks.ts` reads
 * that), and nothing here invents a name.
 */

import { basename } from "node:path";
import { extractImpliedFilePaths } from "../../delegator/plan-validation.js";
import { resolveDeclaredCheckCommands } from "./declared-checks.js";
import { hasEvidenceOnlyWording } from "./deliverable-requirements.js";
import { inferRequiredCheckScripts } from "./work-item-checks.js";

/** The objective-shaped inputs a leaf's check requirement is read from. */
export interface LeafCheckInput {
  title?: string;
  description?: string;
  acceptanceCriteria?: string[];
  /** A whole objective, when there is no work item (a direct `kampaku run`). */
  text?: string;
}

/** A success assertion, the same reading `work-item-checks.ts` applies to a criterion. */
const SUCCESS_ASSERTION =
  /(?:^|[\s`"'(])(?:exits?\s+(?:with\s+)?(?:(?:code|status)\s+)?0|exit\s+(?:code|status)\s*:?\s*0|(?:exit\s+)?status\s*:?\s*(?:is\s+)?0|reported\s+ok|ok\s+line|passes|passing|is\s+green|goes\s+green|succeeds|succeeded|returns?\s+0|ok:\s*true|is\s+clean)(?=$|[\s`"'.,;:)])/i;

/**
 * An expectation that the check comes out **red**.
 *
 * The vocabulary a plan writes for the leaf that proves a checkout is broken, and the reason it is a separate reading
 * from {@link SUCCESS_ASSERTION} rather than the absence of one: a leaf with no success assertion and nothing else is
 * a leaf nobody phrased well, and silence must not be mistaken for permission. Measured 2026-11-09 on suite 19 run
 * `s19r17`, where L1 — *Baseline evidence: reproduce both failures with ./run-tests.sh* — asks for
 * `./run-tests.sh … exits non-zero` and two lines `ending in FAILED`, asserted none of them green, and was still
 * refused `checks_failed` for recording exactly that.
 */
const FAILURE_EXPECTATION =
  /(?:exits?\s+(?:with\s+)?(?:a\s+)?(?:non-?zero|code\s+[1-9]\d*)|non-?zero\s+exit|\bfails?\b|\bfailing\b|\bFAILED\b|\bFAIL\b|reproduc\w*\s+(?:the\s+)?(?:both\s+)?(?:failures?|the\s+failure|defects?))/i;

/**
 * Whether this leaf asks for a check to come out red — an observation, not a repair.
 *
 * Both halves are required: the text must ask for a failing outcome **and** assert nothing green. A repair leaf that
 * says *run ./run-tests.sh, which currently exits non-zero, and make it exit 0* asks for both, and it is a repair:
 * its success assertion is the one that decides.
 */
export function expectsFailingCheck(input: LeafCheckInput): boolean {
  const text = textOf(input);
  if (!FAILURE_EXPECTATION.test(text)) return false;
  return successTexts(input).length === 0;
}

function textOf(input: LeafCheckInput): string {
  if (input.text) return input.text;
  return [input.title, input.description, ...(input.acceptanceCriteria ?? [])].filter(Boolean).join("\n\n");
}

/**
 * A success assertion **scoped to part of the suite**, which is not an assertion that the whole check is green.
 *
 * *"The same quoted `npm test` output shows every pre-existing test still passing: the number of failing tests is
 * exactly 1"* is how a red-baseline leaf states that it broke nothing else. `SUCCESS_ASSERTION` read the word
 * *passing* and counted it as a demand for a green check, so the leaf that exists to produce a failing test was
 * dispatched as a repair, its job was failed `WORKER_CHECKS_INCOMPLETE: Required checks failed: test`, and the run
 * opened a triage blocker on the one deliverable the order asked for (BOARD F-210, measured 2026-12-09 on suite 21's
 * `s21r12`).
 *
 * The qualifier is what makes the difference and it is always written: *pre-existing*, *existing*, *other*,
 * *remaining*, *the rest*, *still*. A criterion without one of those words is a claim about the check as a whole.
 */
const SCOPED_SUCCESS =
  /\b(?:pre-?existing|existing|other|remaining|unrelated|untouched|the rest)\b[^.\n]{0,60}\b(?:pass|passes|passing|green|succeed|succeeds)|\bstill\s+(?:pass|passes|passing|green|succeed|succeeds)\b/i;

/** The criteria of a leaf that require a check to come out green. */
function successTexts(input: LeafCheckInput): string[] {
  if (input.text) return [input.text];
  const criteria = input.acceptanceCriteria ?? [];
  if (criteria.length === 0) return [textOf(input)];
  return criteria.filter((criterion) => SUCCESS_ASSERTION.test(criterion) && !SCOPED_SUCCESS.test(criterion));
}

/**
 * The member check that exercises the source file a repair leaf names, when the leaf cites only the runner.
 *
 * Measured 2026-12-11 on suite 19's `s19r40`: the leaf "Add comment line skip logic in parse_lines()" named
 * `src/ledger/parse.py` and its only success criterion was the aggregate `./run-tests.sh` exits 0. The job fixed
 * the parse defect, `checks/test_parse.py` passed, and the leaf was failed on the aggregate, which still failed
 * on the sibling (F-256). The member is derived by the source file's **stem** (`parse` → `checks/test_parse.py`),
 * and only when exactly one member matches; two matches are an ambiguity the plan has to state.
 */
function derivedMemberChecks(input: LeafCheckInput, checkoutPath: string | undefined): string[] {
  if (!checkoutPath) return [];
  const paths = extractImpliedFilePaths(textOf(input));
  if (paths.length === 0) return [];
  const members = resolveDeclaredCheckCommands(checkoutPath).filter((command) =>
    command.evidence.includes("enumerated by"),
  );
  if (members.length === 0) return [];
  const matched = new Set<string>();
  for (const path of paths) {
    const stem = basename(path).replace(/\.[^.]+$/, "").toLowerCase();
    if (stem.length < 3) continue;
    for (const member of members) {
      if (member.name.toLowerCase().includes(stem)) matched.add(member.name);
    }
  }
  return [...matched];
}

/**
 * A check the repository declares **as a file its runner enumerates**, quoted by this leaf's criteria.
 *
 * The name is the relative path, which is what the runner writes and what the worker's `run_check` resolves; the
 * reading is a quoted-span match against a declaration that exists on disk.
 */
function quotedMemberChecks(input: LeafCheckInput, checkoutPath: string | undefined): string[] {
  if (!checkoutPath) return [];
  // Only the criteria that assert a **good** result, never one that asks for the check's output. The difference is
  // the whole reason a baseline leaf can exist: `Per-check status is recorded separately (ok or FAILED)` is an
  // observation, and requiring it green is the closed loop measured on suite 19 `s19r3`. A criterion that mentions
  // a member without asserting success does not make the member a gate.
  const text = successTexts(input).join("\n");
  const declared = resolveDeclaredCheckCommands(checkoutPath);
  const members = declared.filter((command) => command.evidence.includes("enumerated by"));
  return members
    .filter((member) => text.includes(member.name) || text.includes(member.command))
    .map((member) => member.name);
}

/**
 * The checks a job dispatched for this leaf must **pass**.
 *
 * - names a member of the repository's runner → the member (the leaf's own proof);
 * - names no member → the neutral checks its success assertions require (today's behaviour).
 *
 * `checkoutPath` absent means this process cannot read the checkout, and then nothing is narrowed: a verdict about
 * a repository nobody read is the same mistake in the other direction.
 */
export function requiredPassingChecksFor(input: LeafCheckInput, checkoutPath?: string): string[] {
  if (hasEvidenceOnlyWording(textOf(input))) return [];
  const members = quotedMemberChecks(input, checkoutPath);
  if (members.length > 0) return [...new Set(members)];
  const inferred = [...new Set(successTexts(input).flatMap((text) => inferRequiredCheckScripts(text)))];
  const derived = derivedMemberChecks(input, checkoutPath);
  if (derived.length === 1 && inferred.includes("test")) return derived;
  return inferred;
}

/**
 * The checks a **dispatched job** must pass, which is where a read-only leaf is finally decided.
 *
 * The same rule as {@link requiredPassingChecksFor}, applied at the one point every job passes through. A leaf that
 * may not write cannot make a failing check pass by construction: its job is to run the check and record what it
 * printed. Measured 2026-11-09 on run `s19r13`, where the read-only inventory leaf's job carried
 * `requiredChecks: ["test"]` — inherited from the objective above it, which talks about the whole checkout going
 * green — ran the check, recorded the failure verbatim, wrote nothing (exactly as told), and failed
 * `WORKER_CHECKS_INCOMPLETE`. Twice. The container above it waited on a leaf that could never pass.
 *
 * `readOnly` and the deliverables exemption are one reading (`isEvidenceOnlyObjective`, read here as its narrow
 * wording half, because a criterion is an assertion and not an objective), so the exemption and
 * this constraint cannot disagree.
 */
export function dispatchRequiredChecks(
  input: LeafCheckInput & { readOnly?: boolean },
  checkoutPath?: string,
): string[] {
  if (input.readOnly === true) return [];
  return requiredPassingChecksFor(input, checkoutPath);
}
