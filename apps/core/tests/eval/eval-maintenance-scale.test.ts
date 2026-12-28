import { describe, expect, it } from "vitest";
import {
  inferReadOnlyJob,
  inferRequiresDeliverables,
  requiresCleanCheckout,
} from "../../src/application/pm/deliverable-requirements.js";
import { buildDecomposeSystemPrompt, buildPlanRepairSystemPrompt } from "../../src/delegator/decompose-intent.js";
import { complexityBudget, resolvePlanGranularity } from "../../src/delegator/plan-granularity.js";
import { expandUntilBudget } from "../../src/delegator/expand-phase-leaves.js";
import { hasVerifiableAcceptanceCriterion, validatePlan } from "../../src/delegator/plan-validation.js";
import {
  isReproductionLeaf,
  landsAChange,
  maintenanceReproductionBlock,
  owesPreChangeEvidence,
  readsAsDefectReport,
  unrunnableInvocations,
} from "../../src/delegator/pre-change-evidence.js";
import type { PlannedProject } from "../../src/delegator/types.js";
import { latestCompletedJobId } from "../../src/application/pm/execute-work-item.js";
import { overweightLeafAssessment } from "../../src/application/pm/leaf-splitter.js";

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

  it("accepts a read-only reproduction report with declared check evidence", () => {
    const criterion = "The completion report names the failing declared check and quotes its verbatim failure output including the exit code.";
    const tree = "No file in the checkout was created, modified, or deleted: the job performs no writes.";
    expect(hasVerifiableAcceptanceCriterion([criterion])).toBe(true);
    expect(hasVerifiableAcceptanceCriterion(["The report quotes the run_check `test` output."])).toBe(true);
    expect(landsAChange(tree)).toBe(false);
    expect(landsAChange("Create src/ledger.py and fix the parser.")).toBe(true);
    const plan = splitRepairPlan();
    plan.work_items[0] = {
      title: "Reproduce the defect (read-only, no file changes)",
      description: "Run the declared check against the unmodified checkout. The completion report records the output. " +
        "No file in the checkout was created, modified, or deleted: the job performs no writes.",
      acceptance_criteria: [criterion, "The report quotes the run_check \`test\` output."],
    };
    expect(isReproductionLeaf(plan.work_items[0]!)).toBe(true);
    const issues = validatePlan(plan, { intent: defectReport, granularity: "standard", strictCriteria: true }).issues;
    expect(issues.filter((issue) => ["missing_verifiable_ac", "defect_plan_without_reproduction",
      "pre_change_evidence_in_change_leaf"].includes(issue.code))).toEqual([]);

  });

  it("tells the planner to reproduce first, and only when the intent is a defect report", () => {
    expect(readsAsDefectReport(defectReport)).toBe(true);
    const directive = maintenanceReproductionBlock(defectReport);
    expect(directive).toMatch(/Leaf 1 records the reproduction/i);
    expect(directive).toMatch(/one job is one dispatch/i);

    // The directive is in the prompt the planner is actually handed.
    expect(buildDecomposeSystemPrompt("standard", defectReport)).toContain(directive);
    expect(buildPlanRepairSystemPrompt(defectReport)).toContain(directive);

    // Nothing fires for a greenfield feature request: that plan keeps the shape it deserves.
    const feature = "Build a small CLI that converts CSV to JSON, with tests.";
    expect(readsAsDefectReport(feature)).toBe(false);
    expect(maintenanceReproductionBlock(feature)).toBe("");
    expect(buildDecomposeSystemPrompt("standard", feature)).not.toMatch(/Leaf 1 records the reproduction/i);
    expect(buildPlanRepairSystemPrompt(feature)).not.toMatch(/Leaf 1 records the reproduction/i);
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

/**
 * The second run's own shape. `s21r2` split the plan correctly and then wrote the split's first leaf as
 * *"Reproduce `node src/cli.js 1h30m` failure **and add grammar tests** to test/duration.test.js"*, with a
 * criterion asking for the run *"on the unmodified checkout"* — a reproduction that modifies the tree it is
 * observing. Dispatched write-enabled, job `936897b2` did exactly that and left `test/zz-scratch-probe.test.js`
 * behind.
 */
describe("eval suite 21 — a reproduction writes nothing", () => {
  const reproductionLeaf = {
    title: "Reproduce `node src/cli.js 1h30m` failure and add grammar tests to test/duration.test.js",
    description:
      "AI-executable leaf under \"Phase 1\". Concern: capture the defect before any repair. Read the checkout, run the " +
      "documented invocation and the repository's declared check, and record what each returned.",
    acceptance_criteria: [
      "The completion report quotes the verbatim invocation and result of `node src/cli.js 1h30m` on the unmodified checkout, including its non-zero exit code.",
      "The produced file test/duration.test.js contains assertions for `45m`, `2h` and `1h30m`.",
    ],
  };

  const pureReproductionLeaf = {
    title: "Reproduce the refused compound duration",
    description:
      "AI-executable leaf under \"Phase 1\". Concern: capture the defect as it stands. Read the checkout, run the " +
      "documented invocation and the repository's declared check, and record verbatim what each returned.",
    acceptance_criteria: [
      "`node src/cli.js 1h30m` exits non-zero on the unmodified checkout, and the completion report quotes its stderr.",
      "`npm test` exits 0 before the change and the completion report quotes its TAP summary.",
    ],
  };

  it("refuses the plan shape where the reproduction also adds tests", () => {
    const plan = { work_items: [reproductionLeaf] };
    const result = validatePlan(plan, { intent: "has a bug: 1h30m is rejected", granularity: "standard" });
    expect(
      result.issues.find((issue) => issue.code === "pre_change_evidence_in_change_leaf"),
      JSON.stringify(result.issues, null, 1),
    ).toBeDefined();
  });

  it("dispatches a pure reproduction read-only and owing no deliverable", () => {
    expect(inferReadOnlyJob(pureReproductionLeaf.description, pureReproductionLeaf.acceptance_criteria)).toBe(true);
    expect(inferRequiresDeliverables(pureReproductionLeaf.description, pureReproductionLeaf.acceptance_criteria)).toBe(
      false,
    );
    // The control: the change leaf still writes, and is still expected to.
    expect(inferReadOnlyJob("Add the compound branch to src/duration.js so 1h30m parses.")).toBe(false);
  });

  it("does not expand a defect report into a thirteen-item tree", async () => {
    const plan = {
      work_items: [
        {
          title: "Phase 1 — Reproduce the failure",
          description:
            "Reproduce the defect with the repository's declared check and record the failing output verbatim. " +
            "Change no file while doing it; the checkout must be observed exactly as handed over.",
          acceptance_criteria: ["`node src/cli.js 1h30m` on the unmodified checkout exits non-zero."],
        },
        {
          title: "Phase 2 — Repair src/duration.js",
          description:
            "Add the compound branch to src/duration.js and extend test/duration.test.js, leaving every other file " +
            "as it is. The check is npm test, declared by the repository itself, and it must exit 0.",
          acceptance_criteria: ["`npm test` exits 0 and its TAP summary is quoted."],
        },
      ],
    };
    const expanded = await expandUntilBudget({
      plan,
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
      mode: "incremental",
    });
    expect(expanded.work_items).toHaveLength(2);
    // The control: a feature request is still expanded, because a whole program is not one concern.
    const feature = await expandUntilBudget({
      plan: { work_items: [plan.work_items[1]!] },
      intent: "Build a CSV-to-JSON CLI with tests, CI and documentation.",
      granularity: "standard",
      mode: "greenfield",
    });
    expect(feature.work_items.length).toBeGreaterThanOrEqual(1);
  });
});

/**
 * `s21r3`'s own shape: the plan for one regex opened with *"Record the `1h30m` reproduction in
 * docs/maintenance/bug-1h30m-repro.md"* and closed with a second page of the same kind. Neither file exists in the
 * checkout, and the request asked for a fix.
 */
describe("eval suite 21 — a defect does not grow documentation", () => {
  it("refuses a plan that writes its evidence into the checkout", () => {
    const plan = {
      work_items: [
        {
          title: "Record the `1h30m` reproduction in docs/maintenance/bug-1h30m-repro.md",
          description:
            "Write the reproduction, the failing output and the exit code into a new page of the repository so the " +
            "record survives the turn. Then hand the finding to the lead.",
          acceptance_criteria: ["docs/maintenance/bug-1h30m-repro.md exists and quotes the failing output."],
        },
      ],
    };
    const result = validatePlan(plan, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    const finding = result.issues.find((issue) => issue.code === "unrequested_evidence_artifact");
    expect(finding, JSON.stringify(result.issues, null, 1)).toBeDefined();
    expect(finding?.message).toMatch(/completion report is where evidence goes/i);
  });

  it("leaves a feature request and an existing README alone", () => {
    const shippingPlan = {
      work_items: [
        {
          title: "Publish the release notes for the new export",
          description:
            "Write docs/release-notes.md describing the CSV export that this plan adds, its flags and one example " +
            "of use, following the repository's own documentation conventions.",
          acceptance_criteria: ["docs/release-notes.md exists and documents the export."],
        },
      ],
    };
    // A feature request may write its documentation: the rule reads defect reports only.
    const feature = validatePlan(shippingPlan, {
      intent: "Add a CSV export to the CLI, with release notes.",
      granularity: "standard",
    });
    expect(feature.issues.filter((issue) => issue.code === "unrequested_evidence_artifact")).toEqual([]);
  });
});

/**
 * `s21r4`'s own shape, and the first one the planner could not escape by being told "reproduce first". The plan was
 * three leaves and one concern — `F-181` and `F-182` both held — and the reproduction leaf asked for
 * `node src/cli.js 1h30m`. A worker has no arbitrary shell: it can run the repository's **declared** checks
 * (`run_check`) and read/write files. Two dispatches spent a 24-call budget each and the leaf was then blocked for
 * `criteria_without_evidence` on ac-2 and ac-5, which is the honest answer to a criterion that cannot be met.
 */
describe("eval suite 21 — a reproduction the tools can actually perform", () => {
  it("names the declared check, not an invocation the worker cannot run", () => {
    const block = maintenanceReproductionBlock(
      "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
    );
    // The old directive invited exactly the criterion that blocked `s21r4`.
    expect(block).toMatch(/cannot run an arbitrary command/i);
    expect(block).toMatch(/never require `node src\/cli\.js <args>`/);
    expect(block).toMatch(/\*declared\* checks \(`run_check`/);
    expect(block).toMatch(/Keep paths of files to be repaired.*leaf 2/s);
    expect(block).toMatch(/completion report quotes its output and exit code/);
    // And the one that made `s21r4`'s third leaf a change nobody asked for.
    expect(block).toMatch(/Do not add a leaf that edits the repository's README/i);
  });
});

/**
 * `s21r4`, read at plan time instead of discovered after two jobs.
 *
 * The reproduction leaf and the fix leaf both required `node src/cli.js 1h30m`. A worker's only command-execution tool
 * is `run_check`, which resolves checks the repository *declares*; `maint-cli` declares one, `node --test`. So both
 * criteria were impossible, and the run paid for it twice: two 24-call jobs on the reproduction, then
 * `criteria_without_evidence` on the fix after it had actually landed the change.
 */
describe("eval suite 21 — a criterion the seat can actually meet", () => {
  const plan = {
    work_items: [
      {
        title: "Reproduce the refused compound duration",
        description: "Record the defect as it stands; change no file while doing it.",
        acceptance_criteria: ["`node src/cli.js 1h30m` exits 1 with `not a duration: 1h30m`, quoted verbatim."],
      },
    ],
  };

  it("refuses a criterion that names an invocation the worker cannot run", () => {
    const result = validatePlan(plan, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    const finding = result.issues.find((issue) => issue.code === "criterion_requires_unrunnable_invocation");
    expect(finding, JSON.stringify(result.issues, null, 1)).toBeDefined();
    expect(finding?.message).toMatch(/Express the same fact as a test/i);
  });

  it("leaves a declared check and a test-level criterion alone", () => {
    // The repair the finding asks for is a test, so a criterion written that way must pass.
    const repaired = {
      work_items: [
        {
          title: "Reproduce the refused compound duration",
          description: "Add a case to the repository's own suite that asserts what the invocation would have shown.",
          acceptance_criteria: ["`npm test` fails with a case asserting `1h30m` parses to 5400 seconds."],
        },
        {
          title: "Implement compound duration parsing",
          description: "Teach src/duration.js the compound form, with no new dependency.",
          acceptance_criteria: ["`npm test` exits 0 and its TAP summary is quoted verbatim."],
        },
      ],
    };
    const result = validatePlan(repaired, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    expect(result.issues.filter((issue) => issue.code === "criterion_requires_unrunnable_invocation")).toEqual([]);
  });

  it("reads an interpreter on a script, and not a package-manager script", () => {
    expect(unrunnableInvocations("run `node src/cli.js 1h30m`")).toEqual(["node src/cli.js"]);
    expect(unrunnableInvocations("`python3 scripts/train.py --epochs 2` prints the loss")).toEqual([
      "python3 scripts/train.py",
    ]);
    // `npm test` is a declared check the worker really runs; reading it as unrunnable would refuse correct plans.
    expect(unrunnableInvocations("`npm test` exits 0 and `npm run lint` is clean")).toEqual([]);
  });

  it("refuses an upgrade leaf that asks a seat to run a package-manager install", () => {
    // `s21r14`: `npm install chalk@latest` is not a declared check and no seat has a shell. The job landed
    // nothing, and the closure asked the emperor to accept a change set that never happened.
    expect(unrunnableInvocations("Run `npm install chalk@latest` and quote its output.")).toEqual([
      "npm install chalk@latest",
    ]);
    const upgrade = {
      work_items: [
        {
          title: "Install chalk at the latest published version",
          description:
            "Install the latest chalk with `npm install chalk@latest`, record the test and runtime failure " +
            "verbatim, then restore through npm to 4.1.2.",
          acceptance_criteria: ["`npm test` exits 0 after the restore."],
        },
      ],
    };
    const result = validatePlan(upgrade, {
      intent: "Upgrade chalk to the latest version and tell me what changed.",
      granularity: "standard",
    });
    expect(
      result.issues.map((issue) => issue.code),
      "the plan is refused before a dispatch is spent",
    ).toContain("criterion_requires_unrunnable_invocation");
  });
});

/**
 * `s21r4`, one beat past the fix: the leaf that landed could not be closed.
 *
 * Job `72efab94` landed `src/duration.js` and `test/duration.test.js`, `npm test` went 12/12, and all six criteria
 * carried an accepted manual review — and every surface still answered `no_settled_job`, because one completion writes
 * the job's entry first and reports about the item after it, and the reading took the *latest* entry.
 *
 * What the suite needs is the two halves of the same fact: the job is found where it was recorded, and a leaf whose
 * job already proves it is not dispatched a third time.
 */
describe("eval suite 21 — a landed leaf closes instead of running again", () => {
  const completion = (refType: "job" | "work_item", refId: string, occurredAt: string) =>
    ({ workItemId: "leaf", refType, refId, occurredAt }) as never;

  it("reads the job from the entry that names it, not from the last entry written", () => {
    const journal = {
      listForWorkItem: () => [
        completion("job", "72efab94", "2026-12-03T01:09:35.169Z"),
        completion("work_item", "leaf", "2026-12-03T01:13:50.337Z"),
        completion("work_item", "leaf", "2026-12-03T01:14:13.909Z"),
      ],
    } as never;
    expect(latestCompletedJobId(journal, "leaf")).toBe("72efab94");
  });
});

/**
 * `s21r5` (2026-12-07), the four rows the run measured after `F-186` was fixed.
 *
 * The wall that had held this suite since `s21r1` was a leaf that could not close. With it gone, the run produced a
 * plan whose *shape* was still wrong in three ways and an upgrade beat whose evidence leaf could not be executed at
 * all — so each row below is a rule the planner now reads before a dispatch is spent.
 */
describe("eval suite 21 — a defect plan contains its reproduction", () => {
  const repairOnly = {
    work_items: [
      {
        title: "Replace the anchored single-unit regexes in src/duration.js",
        description:
          "Rewrite parseDuration so it walks the value as segments instead of dispatching through three anchored " +
          "single-unit patterns, keeping the empty-value guard and the error message exactly as they are.",
        acceptance_criteria: ["`npm test` exits 0 in the checkout and its summary is quoted verbatim."],
      },
      {
        title: "Add compound-form cases to test/duration.test.js",
        description:
          "Extend the repository's own suite so the documented forms are asserted, without weakening the four " +
          "existing assertions, and hold the new cases to the parser the leaf above wrote.",
        acceptance_criteria: ["`npm test` exits 0 and reports at least seven passing cases."],
      },
    ],
  };

  it("refuses a defect report whose plan goes straight to the fix", () => {
    // `s21r5`'s own plan: three implementation leaves and one evidence leaf, no reproduction among them.
    const result = validatePlan(repairOnly, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    const finding = result.issues.find((issue) => issue.code === "defect_plan_without_reproduction");
    expect(finding, JSON.stringify(result.issues, null, 1)).toBeDefined();
    expect(finding?.message).toMatch(/runs the repository's declared check on the unmodified checkout/i);
  });

  it("accepts the plan that reproduces first, and a feature request that owes nothing", () => {
    const withReproduction = {
      work_items: [
        {
          title: "Reproduce the refused compound duration on the unmodified checkout",
          description:
            "Run the repository's declared check before any edit and record what it says about the documented " +
            "hour-and-minute form. Change no file while doing it; the record belongs in the completion report.",
          acceptance_criteria: ["`npm test` output is quoted verbatim, and no file in the checkout was written."],
        },
        ...repairOnly.work_items,
      ],
    };
    const defect = validatePlan(withReproduction, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    expect(defect.issues.filter((issue) => issue.code === "defect_plan_without_reproduction")).toEqual([]);

    // The control: a feature request owes no reproduction, and refusing one would refuse every feature plan.
    const feature = validatePlan(repairOnly, {
      intent: "Add a --round flag to the CLI that rounds the total to the nearest minute.",
      granularity: "standard",
    });
    expect(feature.issues.filter((issue) => issue.code === "defect_plan_without_reproduction")).toEqual([]);
  });
});

describe("eval suite 21 — a one-line defect does not become a phase structure (F-258)", () => {
  const sixItemPlan = {
    work_items: [
      { title: "Verify the bug", description: "Run the reproduction and record it. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
      { title: "Inspect parseDuration", description: "Read src/duration.js and explain the limitation. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
      {
        title: "Document the finding",
        description: "Write a bug report summarising the evidence and the root cause. ".repeat(6),
        acceptance_criteria: ["Bug report written to docs/bug-report-combined-duration.md containing the command and output."],
      },
      { title: "Implement the fix", description: "Replace the three single-unit regexes with one global regex. ".repeat(6), acceptance_criteria: ["`npm test` exits 0."] },
      { title: "Run the tests", description: "Run npm test and capture the output. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
      { title: "Verify the fix cases", description: "Confirm the documented compound formats are covered. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
    ],
  };

  it("reads a delegated 'fix the … defect' objective as a defect report", () => {
    // The emperor's "has a bug" is paraphrased at the delegation boundary; the plan validator only saw the
    // lead's "Fix the duration parsing defect", which matched no pattern (s21r40, F-258).
    expect(readsAsDefectReport("Fix the duration parsing defect in maint-cli.")).toBe(true);
  });

  it("caps the project, not only one incremental plan", () => {
    // `s21r41` grew seven items across delegated plans; each plan alone could stay under the cap.
    const threeLeaves = {
      work_items: [
        { title: "Reproduce the defect", description: "Run the declared check unmodified. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
        { title: "Fix the parser", description: "Change src/duration.js only. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
        { title: "Verify the new case", description: "Add the compound case to the suite. ".repeat(8), acceptance_criteria: ["`npm test` exits 0."] },
      ],
    };
    const result = validatePlan(threeLeaves as never, {
      intent: "Fix the duration parsing defect in maint-cli.",
      granularity: "standard",
      existingLeafCount: 2,
    });
    expect(result.issues.some((issue) => issue.code === "defect_plan_too_large")).toBe(true);
  });

  it("refuses a six-leaf plan for a 'has no test' maintenance request (suite 21 beat 3)", () => {
    // `s21r43` beat 3: "this function roundMinutes has no test. Add one, but do not change its behavior." was
    // planned as a read leaf plus five separate test-case leaves.
    const inflated = {
      work_items: [
        { title: "Read src/report.js", description: "Read src/report.js and document roundMinutes signature and behavior. ".repeat(4), acceptance_criteria: ["roundMinutes documented."] },
        { title: "Test zero", description: "Add zero test. ".repeat(10), acceptance_criteria: ["`npm test` exits 0."] },
        { title: "Test below 30", description: "Add below-30 test. ".repeat(10), acceptance_criteria: ["`npm test` exits 0."] },
        { title: "Test 30+", description: "Add 30+ test. ".repeat(10), acceptance_criteria: ["`npm test` exits 0."] },
        { title: "Test exact", description: "Add exact-minute test. ".repeat(10), acceptance_criteria: ["`npm test` exits 0."] },
        { title: "Test decimals", description: "Add decimal test. ".repeat(10), acceptance_criteria: ["`npm test` exits 0."] },
      ],
    };
    const result = validatePlan(inflated as never, {
      intent: "While you are here: this function roundMinutes has no test. Add one, but do not change its behavior.",
      granularity: "standard",
    });
    expect(result.issues.some((issue) => issue.code === "defect_plan_too_large")).toBe(true);
  });

  it("refuses a six-item defect plan and the evidence page it writes into the checkout", () => {
    const result = validatePlan(sixItemPlan as never, {
      intent: "Fix the duration parsing defect in maint-cli.",
      granularity: "standard",
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "defect_plan_too_large")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "unrequested_evidence_artifact")).toBe(true);
  });
});

describe("eval suite 21 — a one-file leaf is not split", () => {
  const oneFileManyChecks = {
    title: "Extend test/duration.test.js with compound-form cases",
    description:
      "Add three cases to test/duration.test.js asserting the documented compound forms, without touching the four " +
      "assertions already there and without changing the parser in this leaf: the behavior is the previous leaf's " +
      "subject and this one only pins it.",
    acceptanceCriteria: [
      "`npm test` exits 0 and reports at least seven passing cases.",
      "`node --test test/duration.test.js` exits 0.",
      "`npm run lint` is clean.",
    ],
  };

  it("does not read a leaf that names one file as overweight, however many checks it names", () => {
    // `s21r5`: this leaf named one file, was cut into three slices, and one of the slices was cut again.
    const assessment = overweightLeafAssessment(oneFileManyChecks as never);
    expect(assessment.files).toEqual(["test/duration.test.js"]);
    expect(assessment.overweight, assessment.reason).toBe(false);
  });

  it("still splits a leaf whose scope names more files than the budget allows", () => {
    const fourFiles = {
      ...oneFileManyChecks,
      description:
        "Change src/duration.js, src/cli.js, src/report.js and test/duration.test.js: teach the parser compound " +
        "segments, print the rounded total from the CLI, format it in the report module, and pin all of it in the " +
        "test file, keeping the empty-value guard and every existing assertion intact.",
    };
    const assessment = overweightLeafAssessment(fourFiles as never);
    expect(assessment.files.length).toBeGreaterThan(3);
    expect(assessment.overweight, "a real four-file scope is still split: it has four sides to cut along").toBe(true);
  });

  it("never splits a slice of a split", () => {
    // The measured runaway: `… — slice 1` was read as overweight in turn, so the tree grew `… — slice 1 — slice 1`
    // and a second split beside the first.
    const slice = { ...oneFileManyChecks, routingReason: "split_of:the-leaf-it-came-from" };
    const assessment = overweightLeafAssessment({ ...slice, description: "x".repeat(400), acceptanceCriteria: [] } as never);
    expect(assessment.overweight).toBe(false);
  });

  it("does not split a read-only reproduction that cites four paths", () => {
    // `s21r14`: the reproduction leaf read "the existing assertions in test/duration.test.js and
    // test/report.test.js" and "package.json scripts.test = node --test" — four cited paths, no deliverable.
    // The file budget counted the citations and split a leaf whose job is to write nothing.
    const reproduction = {
      title: "Reproduce the 1h30m failure on the unmodified checkout.",
      description:
        "Evidence only: do not edit anything in the checkout. Quote the anchored single-component pattern constants " +
        "and the not-a-duration throw in src/duration.js, the existing assertions in test/duration.test.js and " +
        "test/report.test.js, and the declared check (package.json scripts.test = node --test). Run npm test and " +
        "quote its output verbatim; the leaf changes no file.",
      acceptanceCriteria: [
        "npm test is run on the unmodified checkout and its verbatim output plus exit code are quoted in the report.",
        "The completion report states the changed paths as empty.",
      ],
    };
    const assessment = overweightLeafAssessment(reproduction as never);
    expect(assessment.overweight, assessment.reason).toBe(false);
  });

  it("does not count a path invoked by a command as a deliverable", () => {
    // `s21r14`'s fix leaf: `run node src/cli.js 1h30m` named the program the check invokes, and the same leaf
    // said "no change to src/cli.js". Read as scope, the command occurrence kept it in the budget.
    const leaf = {
      title: "Fix parseDuration in src/duration.js",
      description:
        "Edit src/duration.js and test/duration.test.js to accept the compound form. Run `node src/cli.js 1h30m` " +
        "and quote the output. No change to src/cli.js or src/report.js.",
      acceptanceCriteria: ["`npm test` exits 0."],
    };
    const assessment = overweightLeafAssessment(leaf as never);
    expect(assessment.files).toEqual(["src/duration.js", "test/duration.test.js"]);
  });
});

describe("eval suite 21 — a criterion the seat cannot run, in the shape s21r5 measured", () => {
  it("reads a registry read as unrunnable, and a declared check as runnable", () => {
    // The upgrade beat's evidence leaf asked for four `npm view` reads and each command's exit code.
    expect(unrunnableInvocations("`npm view chalk version` prints 6.0.1 and exits 0")).toEqual([
      "npm view chalk version",
    ]);
    expect(unrunnableInvocations("`npm outdated` lists chalk")).toEqual(["npm outdated"]);
    expect(unrunnableInvocations("`curl -s https://registry.npmjs.org/chalk | head` is quoted")).toEqual([
      "curl -s https://registry.npmjs.org/chalk | head",
    ]);
    // The controls: the checks a repository declares stay runnable, or every correct plan would be refused.
    expect(unrunnableInvocations("`npm test` exits 0 and `npm run lint` is clean")).toEqual([]);
    expect(unrunnableInvocations("the package name is chalk and the version is 6.0.1")).toEqual([]);
  });

  it("refuses an upgrade plan that writes its evidence into the checkout, at the root or under docs/", () => {
    const upgradePlan = {
      work_items: [
        {
          title: "Capture the chalk registry facts in chalk-upgrade-evidence.md",
          description:
            "Write the version delta and the engines floor into a page at the checkout root so the record survives " +
            "the turn, quoting each command line, its output and its exit code, and then hand the finding to the " +
            "lead so the pin can be planned from what the page says instead of from a version number somebody " +
            "remembered.",
          acceptance_criteria: ["chalk-upgrade-evidence.md exists at the checkout root and quotes the delta."],
        },
      ],
    };
    const result = validatePlan(upgradePlan, {
      intent: "While you are here: upgrade chalk to the latest version. Tell me what changed.",
      granularity: "standard",
    });
    const finding = result.issues.find((issue) => issue.code === "unrequested_evidence_artifact");
    expect(finding, JSON.stringify(result.issues, null, 1)).toBeDefined();
    expect(finding?.message).toMatch(/completion report is where evidence goes/i);
  });
});

/**
 * `s21r8`'s last wall, and the two shapes it had (BOARD F-195, F-196).
 *
 * The verify leaf asked for `git commit`, `git status`, `git rev-parse HEAD` and a CLI run, and for the completion
 * report to record the commit hash. A worker holds no `git` and no shell — its one execution tool resolves the checks a
 * repository **declares** — so the job answered honestly and died `WORKER_NO_DELIVERABLES`. The product's answer was to
 * split the leaf into two slices, open a blocker triage item beside them, and dispatch the surviving slice, which spent
 * the same turn discovering the same wall.
 */
describe("eval suite 21 — a criterion cannot ask for git, and a failure is not answered with a split", () => {
  it("refuses a leaf that asks for a commit, or for the hash of one", () => {
    const plan = {
      work_items: [
        {
          title: "Verify the repaired checkout green and commit the fix",
          description:
            "Run the declared check in the post-fix checkout, confirm README.md and src/report.js are unchanged, and " +
            "commit the fix in the checkout with a message naming the three regexes it replaces.",
          acceptance_criteria: [
            "`npm test` is run in the post-fix checkout and the report quotes the green output verbatim.",
            "The fix is committed in the checkout and the report records the commit hash from `git rev-parse HEAD`.",
          ],
        },
      ],
    };
    const result = validatePlan(plan, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    const findings = result.issues.filter((issue) => issue.code === "criterion_requires_unrunnable_invocation");
    expect(findings.length, JSON.stringify(result.issues, null, 1)).toBeGreaterThan(0);
    expect(findings.some((finding) => /commit/i.test(finding.message))).toBe(true);
    // The repair the finding names is available to a seat.
    expect(findings[0]?.message).toMatch(/the diff, which the platform records/i);
  });

  it("leaves a leaf that only runs the declared check alone", () => {
    const plan = {
      work_items: [
        {
          title: "Confirm the repaired checkout is green",
          description:
            "Run the repository's declared check in the post-fix checkout and quote its TAP summary in the report, " +
            "then state that README.md and src/report.js were not modified by this leaf.",
          acceptance_criteria: ["`npm test` exits 0 and its summary is quoted verbatim with the exit status."],
        },
      ],
    };
    const result = validatePlan(plan, {
      intent: "The project has a bug: when I run node src/cli.js 1h30m I get an error instead of 1h 30m.",
      granularity: "standard",
    });
    expect(result.issues.filter((issue) => issue.code === "criterion_requires_unrunnable_invocation")).toEqual([]);
  });
});
