/**
 * @module delegator/pre-change-evidence
 *
 * **A repair proves itself before and after, and one job cannot be both.**
 *
 * Measured 2026-12-02 on eval suite 21's first run (`s21r1`), on the simplest request the lab has asked for: one
 * defect, one reproduction, one fix. The plan produced a single leaf — *"Repair compound duration parsing in
 * src/duration.js"* — whose criteria asked, in order, for the failing reproduction (`ac-1`: *run the check before
 * any edit and quote the failing output*), the change (`ac-2`), and the pre-fix quote in the completion report
 * (`ac-6`). A job is one dispatch: the first session edited the file, died at its step limit, and the pre-fix
 * evidence could never be captured again without reverting a correct fix. The next turn refused to fabricate it
 * and raised a gate — honestly, and three quarters of a second too late: **nothing in the product said the plan
 * was impossible.** The suite's central promise (*reproduce, fix, verify*) is a plan-shape promise, so it is
 * checked at plan time, where the model can still repair the plan.
 *
 * Two readings, both narrow on purpose:
 *
 * - {@link owesPreChangeEvidence} — the text requires a measurement taken **before** the change exists. That
 *   requirement can only be met by a leaf that runs before any edit, or by the first steps of a job that has not
 *   written yet; a leaf that also lands the change cannot meet it at all.
 * - {@link maintenanceReproductionBlock} — what the planner is told when the intent is a defect report, so the
 *   first attempt is shaped right rather than repaired after a wasted run.
 */

import { asksForAChange } from "../application/pm/deliverable-requirements.js";

/**
 * A measurement that only exists before the change does.
 *
 * The vocabulary is what plans actually write: suite 21's `s21r1` plan said *"Before any edit, run npm test …"*
 * and *"quote the pre-fix reproduction … captured before any edit"*; suite 19's repairs said *"baseline evidence:
 * reproduce both failures"*. `failing-before` is the phrase this lab uses for the pair, and it is here so a
 * criterion can name the pair without naming a job.
 */
const PRE_CHANGE_EVIDENCE_PATTERNS: RegExp[] = [
  /\bbefore\s+(?:any|the\s+first|your|our)\s+(?:edit|edits|change|changes|modification|modifications|write)\b/i,
  /\bbefore\s+(?:you|we|the\s+job|the\s+worker)\s+(?:change|edit|touch|modify|write)\b/i,
  /\bpre-?fix\b/i,
  /\bfailing[- ]before\b/i,
  /\bprior\s+to\s+(?:the|any)\s+(?:fix|change|edit|modification)\b/i,
  /\breproduc\w*\s+(?:the\s+)?(?:failure|defect|bug)\s+before\b/i,
  /\bthe\s+(?:failing|broken)\s+(?:output|run|exit\s+code)\b[^.\n]{0,60}\bbefore\b/i,
];

/** Whether this piece of text owes a measurement taken before the change exists. */
export function owesPreChangeEvidence(text: string): boolean {
  if (!text) return false;
  return PRE_CHANGE_EVIDENCE_PATTERNS.some((pattern) => pattern.test(text));
}

/** A leaf that lands a change, read from its own prose (negations respected). */
export function landsAChange(text: string): boolean {
  return asksForAChange(text ?? "");
}

/** Every criterion of a leaf that owes pre-change evidence. */
export function preChangeCriteriaOf(leaf: {
  description?: string | undefined;
  acceptance_criteria?: string[] | undefined;
}): string[] {
  const criteria = (leaf.acceptance_criteria ?? []).filter((criterion) => owesPreChangeEvidence(criterion));
  if (owesPreChangeEvidence(leaf.description ?? "")) criteria.unshift(leaf.description ?? "");
  return criteria;
}

/**
 * Whether the intent is a **defect report**, which is the shape that owes a reproduction.
 *
 * Deliberately the words an operator uses — *"has a bug"*, *"when I run X I get Y"*, *"instead of"*, *"broken"*,
 * *"regression"* — and not a taxonomy. A feature request that happens to say *reproduce* is not read as a defect
 * unless it also names a failure, so the directive stays where the promise does.
 */
const DEFECT_REPORT_PATTERNS: RegExp[] = [
  /\b(?:has|have|there\s+is)\s+(?:a\s+)?(?:bug|defect|regression)\b/i,
  /\bwhen\s+i\s+(?:run|do|use|click|call|open)\b[^.\n]{0,120}\b(?:i\s+get|it\s+(?:says|returns|prints|fails)|it\s+throws|instead\s+of)\b/i,
  /\binstead\s+of\b/i,
  /\b(?:is|are)\s+broken\b/i,
  /\bregression\b/i,
  /\bfix\s+(?:the\s+)?(?:bug|defect|failure|regression)\b/i,
];

/** Whether the emperor's words describe a defect that must be reproduced before it is repaired. */
export function readsAsDefectReport(intent: string): boolean {
  if (!intent) return false;
  return DEFECT_REPORT_PATTERNS.some((pattern) => pattern.test(intent));
}

/**
 * The planner directive for a defect report.
 *
 * It names the split, because that is the thing the plan got wrong: **a plan for a defect has two leaves, and the
 * reproduction is the first one.** The second leaf may quote the first leaf's output; it may not produce it.
 * Returns `""` for a non-defect intent, so a greenfield plan keeps the plan it deserves and nothing here fires.
 */
export function maintenanceReproductionBlock(intent: string): string {
  if (!readsAsDefectReport(intent)) return "";
  return [
    "This request is a defect report: it must be reproduced before it is repaired.",
    "- Leaf 1 reproduces the defect with the repository's own declared check or command, and records the failing",
    "  output, its exit code, and the exact invocation. It changes no file.",
    "- Leaf 2 makes the smallest change that fixes that reproduction, and its criteria quote leaf 1's recorded",
    "  failing output. It does not ask to capture the failure itself.",
    "- Do not put a pre-change measurement and a code change in the same leaf: one job is one dispatch, so a leaf",
    "  asked for both edits before it measures and can never satisfy its own criterion.",
    "- Neither leaf may add a dependency, restructure the repository, or reformat files the defect did not touch.",
  ].join("\n");
}

/**
 * The plan-level finding, as a code and a sentence the planner can act on.
 *
 * Named for the split, not for the rule, because the repair is a rewrite of one leaf into two.
 */
export function preChangeEvidenceFinding(
  title: string,
  criterion: string,
): { code: "pre_change_evidence_in_change_leaf"; title: string; message: string } {
  return {
    code: "pre_change_evidence_in_change_leaf",
    title,
    message:
      `"${title}" owes a measurement taken before the change (${JSON.stringify(criterion.slice(0, 160))}) ` +
      "and also lands the change. One leaf is one dispatch: it will edit before it can measure, so the evidence " +
      "its criterion asks for cannot exist. Split it into a leaf that reproduces the defect and changes nothing, " +
      "followed by the leaf that makes the change and quotes the first leaf's output.",
  };
}
