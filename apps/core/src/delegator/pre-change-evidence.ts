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
 * and raised a gate — honestly, and two turns too late: **nothing in the product said the plan was impossible.**
 * The suite's promise (*reproduce, fix, verify*) is a plan-shape promise, so it is checked at plan time, where the
 * model can still repair the plan.
 *
 * Three readings, all narrow on purpose, and the two vocabularies live in
 * `application/pm/reproduction-evidence.ts` so the obligation classifier can read them too:
 *
 * - {@link owesPreChangeEvidence} — the text requires a measurement taken **before** the change exists;
 * - {@link landsAChange} — the text asks for the work to be done, negations respected;
 * - {@link maintenanceReproductionBlock} — what the planner is told when the intent is a defect report, so the
 *   first attempt is shaped right instead of repaired after a wasted run.
 */

import { asksForAChange, bansWriting } from "../application/pm/deliverable-requirements.js";
import { owesPreChangeEvidence, readsAsDefectReport } from "../application/pm/reproduction-evidence.js";

export { owesPreChangeEvidence, readsAsDefectReport };

/**
 * A leaf that lands a change, read from its own prose (negations respected).
 *
 * A **ban** settles it before the verbs are read: *"change no file in the checkout while doing it"* is how a
 * reproduction states its own read-only-ness, and `asksForAChange` reads the `change` and not the `no` that follows
 * it. The ban is the stronger statement, so it wins — measured on the reproduction leaf this suite's split plan
 * writes.
 */
export function landsAChange(text: string): boolean {
  const whole = text ?? "";
  if (bansWriting(whole)) return false;
  return asksForAChange(whole);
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

/** The text a leaf is judged on: its title, its description and its criteria, as one paragraph. */
export function leafTextOf(leaf: {
  title?: string | undefined;
  description?: string | undefined;
  acceptance_criteria?: string[] | undefined;
}): string {
  return [leaf.title ?? "", leaf.description ?? "", ...(leaf.acceptance_criteria ?? [])].join("\n");
}

/**
 * Whether this leaf is a **reproduction**: it owes the pre-change measurement and it does not land the change.
 *
 * That is the first half of the split, and it is what makes the job read-only — see
 * `inferReadOnlyJob` in `application/pm/deliverable-requirements.ts`. A leaf that owes the measurement *and*
 * writes is refused at plan time instead, because it cannot satisfy its own criterion.
 */
export function isReproductionLeaf(leaf: {
  title?: string | undefined;
  description?: string | undefined;
  acceptance_criteria?: string[] | undefined;
}): boolean {
  const text = leafTextOf(leaf);
  if (!owesPreChangeEvidence(text) && !owesPreChangeEvidence((leaf.acceptance_criteria ?? []).join("\n"))) {
    return false;
  }
  return !landsAChange(text);
}

/**
 * The planner directive for a defect report.
 *
 * It names the split, because that is the thing the plan got wrong twice: **a plan for a defect has three leaves
 * at most, and the reproduction is the first one.** The second may quote the first's output; it may not produce
 * it. Returns `""` for a non-defect intent, so a greenfield plan keeps the plan it deserves and nothing here fires.
 */
export function maintenanceReproductionBlock(intent: string): string {
  if (!readsAsDefectReport(intent)) return "";
  return [
    "This request is a defect report: it must be reproduced before it is repaired.",
    "- The plan has two or three leaves in total. Do not split it further: one defect is one concern.",
    "- Leaf 1 reproduces the defect with the repository's own declared check or command and records the failing",
    "  output, its exit code, and the exact invocation. It **changes no file** — do not add, extend or edit any",
    "  test in it, and do not ask it to write a reproduction script into the checkout.",
    "- Leaf 2 makes the smallest change that fixes that reproduction, and its criteria quote leaf 1's recorded",
    "  failing output. It does not ask to capture the failure itself.",
    "- Do not plan a new documentation page, an audit file or an evidence directory for this request: the",
    "  completion report is where the evidence goes.",
    "- Do not put a pre-change measurement and a code change in the same leaf: one job is one dispatch, so a leaf",
    "  asked for both edits before it measures and can never satisfy its own criterion.",
    "- No dependency, restructuring, or formatting change the defect does not require.",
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
