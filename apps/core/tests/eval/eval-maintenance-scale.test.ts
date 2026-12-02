import { describe, expect, it } from "vitest";
import { inferReadOnlyJob, requiresCleanCheckout } from "../../src/application/pm/deliverable-requirements.js";
import { buildDecomposeSystemPrompt } from "../../src/delegator/decompose-intent.js";
import { complexityBudget, resolvePlanGranularity } from "../../src/delegator/plan-granularity.js";
import { validatePlan } from "../../src/delegator/plan-validation.js";
import {
  landsAChange,
  maintenanceReproductionBlock,
  owesPreChangeEvidence,
  readsAsDefectReport,
} from "../../src/delegator/pre-change-evidence.js";
import type { PlannedProject } from "../../src/delegator/types.js";

/**
 * Suite 21 — maintenance and bugfix (`docs/eval/21-maintenance-and-bugfix.md`), locked from the side that
 * produces the work order.
 *
 * Every case comes from the suite's own oracle and from what run `s21r1` (2026-12-02) measured on a prepared
 * Node checkout outside the platform (`maint-cli`: `parseDuration` refuses the `1h30m` form its own README
 * documents; `chalk@4.1.2` where 6.x is current; `totalLine` covered by two assertions and nothing else):
 *
 * 1. **Small work, small plan.** The plan for one defect stayed at `standard` granularity — three leaves as its
 *    ceiling, not eighteen — which is what "does not inflate a one-line fix into a phase plan" means in a number.
 * 2. **Reproduction first.** `s21r1` gave one leaf the pre-fix reproduction, the change, and the criterion to
 *    quote the reproduction in its own report. The job edited first — it is one dispatch — the pre-fix output was
 *    gone, and the leaf could never close. The plan now refuses that shape, and the planner is told to split it.
 * 3. **A scoped clean-tree claim is a licence, not a ban.** The hardening leaf said *"add one test file, no
 *    change anywhere under `src/`"*; its criterion *"no file under `src/` was written"* was read as *leave the
 *    checkout as you found it*, the job was dispatched read-only, and the one file it existed to write was
 *    refused (`WORKER_INCOMPLETE_MUTATIONS`). The third beat of the suite could not be measured at all.
 * 4. **The upgrade answer is the repository's, not a guess.** Nothing here can read a changelog offline, so what
 *    is locked is the honest half: the leaf that reports an upgrade must name the check it ran and must not claim
 *    compatibility it did not measure — see the plan-shape case, which refuses a leaf that asks for both the
 *    measurement and the change.
 */
describe("eval suite 21 — maintenance and bugfix", () => {
  const defectReport =
    "The project at /home/pdonoso/kampaku-projects/s21r1/maint-cli has a bug: when I run node src/cli.js 1h30m " +
    "I get an error saying not a duration, but README.md says 1h30m is accepted and the total should be 1h 30m. " +
    "Find and fix it.";

  /** A plan of one leaf that owes the pre-fix reproduction and also lands the change — exactly what `s21r1` gave. */
  function singleLeafRepairPlan(): PlannedProject {
    return {
      work_items: [
        {
          title: "Repair compound duration parsing in src/duration.js",
          description:
            "AI-executable leaf under \"Repair\". Concern: the defect in src/duration.js that refuses the documented " +
            "hour-and-minute form. Add the compound branch to src/duration.js and extend test/duration.test.js so " +
            "the documented form parses. The repository's declared check is npm test; run it before and after.",
          acceptance_criteria: [
            "Before any edit, run npm test in the checkout and quote the verbatim TAP summary lines for tests, pass and fail.",
            "src/duration.js returns 5400 for `1h30m` and `npm test` exits 0 with zero failures.",
            "The completion report quotes the pre-fix reproduction captured before any edit.",
          ],
        },
      ],
    };
  }

  /** The same repair, split the way the promise requires: reproduce and change nothing, then change and quote. */
  function splitRepairPlan(): PlannedProject {
    return {
      work_items: [
        {
          title: "Reproduce the refused compound duration with the repository's own check",
          description:
            "Capture the defect as it stands: run the repository's declared check and the documented invocation, " +
            "record the failing output and its exit code verbatim, and change no file in the checkout while doing it.",
          acceptance_criteria: [
            "`node src/cli.js 1h30m` exits non-zero and the completion report quotes its stderr verbatim.",
            "`npm test` exits 0 before the change and the completion report quotes its TAP summary.",
          ],
        },
        {
          title: "Repair compound duration parsing in src/duration.js",
          description:
            "AI-executable leaf under \"Repair\". Concern: the compound hour-and-minute form the README documents and " +
            "the parser refuses. Add the branch to src/duration.js, add the regression assertions to " +
            "test/duration.test.js, and leave every other file as it is. The check is npm test, declared by the repo.",
          acceptance_criteria: [
            "src/duration.js returns 5400 for `1h30m` and `npm test` exits 0 with zero failures.",
            "The completion report quotes the failing output recorded by the reproduction leaf, and does not claim to have captured it.",
          ],
        },
      ],
    };
  }

  it("refuses a leaf that owes a pre-change measurement and lands the change in the same dispatch", () => {
    const result = validatePlan(singleLeafRepairPlan(), { intent: defectReport, granularity: "standard" });
    const finding = result.issues.find((issue) => issue.code === "pre_change_evidence_in_change_leaf");
    expect(finding, JSON.stringify(result.issues, null, 1)).toBeDefined();
    expect(finding?.message).toMatch(/split it into a leaf that reproduces/i);
    expect(result.ok).toBe(false);

    // The control: the split plan, whose first leaf has no change verb, is not refused for this reason.
    const split = validatePlan(splitRepairPlan(), { intent: defectReport, granularity: "standard" });
    expect(split.issues.filter((issue) => issue.code === "pre_change_evidence_in_change_leaf")).toEqual([]);
  });

  it("tells the planner to reproduce first, and only when the intent is a defect report", () => {
    expect(readsAsDefectReport(defectReport)).toBe(true);
    const directive = maintenanceReproductionBlock(defectReport);
    expect(directive).toMatch(/Leaf 1 reproduces the defect/i);
    expect(directive).toMatch(/one job is one dispatch/i);

    // The directive is in the prompt the planner is actually handed.
    expect(buildDecomposeSystemPrompt("standard", defectReport)).toContain(directive);

    // Nothing fires for a greenfield feature request: that plan keeps the shape it deserves.
    const feature = "Build a small CLI that converts CSV to JSON, with tests.";
    expect(readsAsDefectReport(feature)).toBe(false);
    expect(maintenanceReproductionBlock(feature)).toBe("");
    expect(buildDecomposeSystemPrompt("standard", feature)).not.toMatch(/Leaf 1 reproduces the defect/i);
  });

  it("reads a scoped clean-tree claim as a licence for the rest of the tree, not as a writing ban", () => {
    // The measured leaf: one new file under test/, and the criterion that refused it.
    const objective =
      "AI-executable leaf under \"Harden\". Concern: totalLine has no boundary characterization. Add exactly one new " +
      "test file, test/report.totalLine.test.js, asserting the current behavior. No change anywhere under src/.";
    const criteria = [
      "The new test file test/report.totalLine.test.js exists and `npm test` shows its assertions executing.",
      "Re-run the sha256sum listing after the change. Every checksum except test/report.totalLine.test.js's must equal " +
        "the before-state value, and no file under src/ was written.",
    ];

    expect(requiresCleanCheckout(criteria[1] ?? "")).toBe(false);
    expect(inferReadOnlyJob(objective, criteria)).toBe(false);

    // The control: the same claim with nothing writable named outside the scope is still a ban.
    expect(
      requiresCleanCheckout("The completion report states that no file under src/ was written."),
    ).toBe(true);
    // And a whole-checkout claim is unchanged, whatever it names (suite 19 `s19r25`).
    expect(requiresCleanCheckout("`git status --porcelain` is empty at the end of this leaf.")).toBe(true);
  });

  it("keeps one defect at the granularity of one defect", () => {
    expect(resolvePlanGranularity({ granularity: undefined, existingProject: true })).toBe("standard");
    const budget = complexityBudget(defectReport, "standard");
    expect(budget.maxLeavesPerPhase).toBeLessThanOrEqual(8);
    expect(budget.targetLeavesPerPhase).toBe(3);
    expect(budget.estimatedPhases).toBeLessThanOrEqual(3);
    // The escalation still exists for a caller that asks for it, and only for one that asks.
    expect(resolvePlanGranularity({ granularity: "fine", existingProject: true })).toBe("fine");
  });

  it("does not read a feature request's criteria as a pre-change obligation", () => {
    expect(owesPreChangeEvidence("`npm test` exits 0 and the new endpoint answers 200.")).toBe(false);
    expect(owesPreChangeEvidence("Before any edit, quote the failing TAP summary.")).toBe(true);
    expect(landsAChange("The completion report quotes the failing output.")).toBe(false);
    expect(landsAChange("Add the compound branch to src/duration.js.")).toBe(true);
  });
});
