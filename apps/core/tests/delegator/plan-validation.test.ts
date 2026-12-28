import { describe, expect, it } from "vitest";
import { complexityBudget, countIntentFeatures, resolvePlanGranularity } from "../../src/delegator/plan-granularity.js";
import {
  dropInvalidLeaves,
  hasVerifiableAcceptanceCriterion,
  isOverweightPlannedLeaf,
  validatePlan,
} from "../../src/delegator/plan-validation.js";
import { expandPhaseLeavesStub, findNodesNeedingExpansion } from "../../src/delegator/expand-phase-leaves.js";
import type { PlannedProject } from "../../src/delegator/types.js";

describe("plan validation", () => {
  it("does not treat a later read-only verification as a file producer", () => {
    const plan: PlannedProject = {
      work_items: [
        { title: "Survey toolchain and codebase (read-only)", description: "Inspect src/words.py and the declared runner.",
          priority: 0, acceptance_criteria: ["src/words.py exists"] },
        { title: "Implement the small change in src/words.py", description: "Update src/words.py.",
          priority: 1, acceptance_criteria: ["src/words.py contains the requested behavior"] },
        { title: "Verify with make check and report evidence",
          description: "Run make check against the existing src/words.py and report the output.",
          priority: 2, acceptance_criteria: ["make check exits 0"] },
      ],
    };
    const result = validatePlan(plan, { intent: "Implement a small change", granularity: "standard", mode: "incremental" });
    expect(result.issues.filter(issue => issue.code === "criterion_depends_on_later_leaf")).toEqual([]);
  });

  it("rejects a leaf whose criterion requires a path produced by a later leaf (F-079)", () => {
    const plan: PlannedProject = {
      work_items: [
        { title: "CLI phase", description: "A container for the command-line deliverable and its implementation.", priority: 0 },
        {
          title: "Document the CLI contract",
          description:
            "Write docs/architecture/cli.md with the command syntax, supported options, input rules, output format, and examples. Keep the document concise and self-contained for package users.",
          priority: 1,
          parent_ref: "CLI phase",
          acceptance_criteria: [
            "Every command quoted in the document was executed verbatim from the project checkout and behaves as written.",
            "tests/test_cli.py exists and verifies the documented command.",
          ],
        },
        {
          title: "Implement the CLI",
          description:
            "Create src/textstats/cli.py and wire the command parser to the existing package entry point, preserving the documented options and output format.",
          priority: 2,
          parent_ref: "CLI phase",
          acceptance_criteria: ["The CLI command returns a result for a valid input."],
        },
        {
          title: "Add CLI tests",
          description:
            "Create tests/test_cli.py with cases for the documented options, valid input, and expected command output.",
          priority: 3,
          parent_ref: "CLI phase",
          acceptance_criteria: ["The tests pass."],
        },
      ],
    };

    const result = validatePlan(plan, {
      intent: "Document and implement the command-line interface",
      granularity: "standard",
      mode: "incremental",
    });
    expect(result.issues.filter((issue) => issue.code === "criterion_depends_on_later_leaf")).toHaveLength(2);
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: "criterion_depends_on_later_leaf",
      title: "Document the CLI contract",
      message: expect.stringContaining("Implement the CLI"),
    }));

    const orderedPlan: PlannedProject = {
      work_items: [plan.work_items[0]!, plan.work_items[2]!, plan.work_items[3]!, plan.work_items[1]!],
    };
    const ordered = validatePlan(orderedPlan, {
      intent: "Document and implement the command-line interface",
      granularity: "standard",
      mode: "incremental",
    });
    expect(ordered.issues.some((issue) => issue.code === "criterion_depends_on_later_leaf")).toBe(false);
  });

  it("requires dependency edges asserted by the plan coherence strategy (F-072)", () => {
    const longDescription =
      "Implement the named package component with its declared inputs, outputs, error behavior, and integration notes. Preserve the existing repository structure and provide enough detail for an assigned worker to complete this step without inventing scope or depending on undocumented follow-up work.";
    const plan: PlannedProject = {
      coherence_strategy:
        "Strict dependency order: leaf 1 (summary module) before leaf 2 (CLI entry point), leaf 2 before leaves 3 and 4, and leaf 5 only after leaves 3 and 4.",
      work_items: [
        { title: "Summary module", description: longDescription, priority: 0, acceptance_criteria: ["npm test passes"] },
        { title: "CLI entry point", description: longDescription, priority: 1, depends_on: [], acceptance_criteria: ["npm test passes"] },
        { title: "CLI unit tests", description: longDescription, priority: 2, depends_on: ["CLI entry point"], acceptance_criteria: ["npm test passes"] },
        { title: "CLI integration tests", description: longDescription, priority: 3, depends_on: ["CLI entry point"], acceptance_criteria: ["npm test passes"] },
        { title: "Package verification", description: longDescription, priority: 4, depends_on: ["CLI unit tests", "CLI integration tests"], acceptance_criteria: ["npm test passes"] },
      ],
    };
    const input = { intent: "Implement and verify a CLI package", granularity: "standard" as const, mode: "incremental" as const };

    const missing = validatePlan(plan, input).issues.filter((issue) => issue.code === "missing_coherence_dependency");
    expect(missing).toHaveLength(1);
    expect(missing[0]).toMatchObject({
      title: "CLI entry point",
      message: expect.stringContaining('leaf 1 ("Summary module")'),
    });

    const complete = {
      ...plan,
      work_items: plan.work_items.map((item) =>
        item.title === "CLI entry point" ? { ...item, depends_on: ["Summary module"] } : item,
      ),
    };
    expect(validatePlan(complete, input).issues.some((issue) => issue.code === "missing_coherence_dependency")).toBe(false);
  });

  it("rejects dependency edges that deadlock plan containment or form a cycle (F-132)", () => {
    const validate = (work_items: PlannedProject["work_items"]) => validatePlan(
      { work_items },
      { intent: "small change", granularity: "standard", mode: "incremental" },
    );

    const ownChild = validate([
      { title: "Phase", description: "Container", priority: 0, depends_on: ["Leaf"] },
      { title: "Leaf", description: "Implement src/a.ts", priority: 1, parent_ref: "Phase", acceptance_criteria: ["make check passes"] },
    ]);
    expect(ownChild.issues.filter((issue) => issue.code === "invalid_dependency_graph")).toHaveLength(1);

    const childParent = validate([
      { title: "Phase", description: "Container", priority: 0 },
      { title: "Leaf", description: "Implement src/a.ts", priority: 1, parent_ref: "Phase", depends_on: ["Phase"], acceptance_criteria: ["make check passes"] },
    ]);
    expect(childParent.issues.filter((issue) => issue.code === "invalid_dependency_graph")).toHaveLength(1);

    const cycle = validate([
      { title: "First", description: "Implement src/a.ts", priority: 0, depends_on: ["Second"], acceptance_criteria: ["make check passes"] },
      { title: "Second", description: "Implement src/b.ts", priority: 1, depends_on: ["First"], acceptance_criteria: ["make check passes"] },
    ]);
    expect(cycle.issues.some((issue) => issue.code === "invalid_dependency_graph" && issue.message.includes("cycle"))).toBe(true);
  });

  it("counts major features from intent", () => {
    expect(
      countIntentFeatures("canvas editor, BYOT upload, SSIM loop, wiki, CI, and audit"),
    ).toBeGreaterThanOrEqual(5);
  });

  it("defaults to standard, and `fine` is an escalation a caller asks for", () => {
    // The default used to be `fine` for any new project, which priced the plan before it knew the request:
    // suite 07's run 17 asked for one vertical slice and the `fine` quota answered with 29,481 output tokens
    // in one response and 231,464 in five minutes. A quota is a ceiling, not a target — see
    // `resolvePlanGranularity`.
    expect(resolvePlanGranularity({})).toBe("standard");
    expect(resolvePlanGranularity({ existingProject: true })).toBe("standard");
    expect(resolvePlanGranularity({ granularity: "standard" })).toBe("standard");
    // Escalation still works, and is how a whole-program plan asks for the detail.
    expect(resolvePlanGranularity({ granularity: "fine" })).toBe("fine");
  });

  it("keeps standard plans compact enough to avoid filler tasks", () => {
    const budget = complexityBudget("Build a learning UI, lesson, speech activity, and progress model", "standard", 4);
    expect(budget.minLeavesPerPhase).toBe(1);
    expect(budget.minTotalLeaves).toBeLessThanOrEqual(20);
  });

  it("rejects thin leaves and missing verifiable AC", () => {
    const plan: PlannedProject = {
      work_items: [
        { title: "Phase 1", description: "Container", priority: 0 },
        {
          title: "Do everything",
          description: "Too short",
          priority: 1,
          parent_ref: "Phase 1",
          acceptance_criteria: ["looks good"],
        },
      ],
    };
    const result = validatePlan(plan, {
      intent: "Build canvas, API, tests, wiki, CI",
      granularity: "fine",
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((issue) => issue.code === "thin_description")).toBe(true);
    expect(result.issues.some((issue) => issue.code === "missing_verifiable_ac")).toBe(true);
    expect(findNodesNeedingExpansion(plan, "fine", "greenfield", "Build canvas, API, tests, wiki, CI").map((item) => item.title)).toContain("Do everything");
  });

  it("strict planner validation rejects a mixed leaf whose judgement criterion names no path or check (F-332/F-333)", () => {
    const longDescription =
      "Implement the Go service data model in internal/models/models.go with the Account, Entry and " +
      "BalanceResponse types, JSON tags, and no persistence logic in this leaf; this description is long " +
      "enough to clear the two-hundred-character floor for a planned leaf.";
    const plan: PlannedProject = {
      work_items: [
        { title: "Phase", description: "Container", priority: 0 },
        {
          title: "Data models",
          description: longDescription,
          priority: 1,
          parent_ref: "Phase",
          acceptance_criteria: [
            "File internal/models/models.go exists with Account, Entry, BalanceResponse",
            "JSON tags match API specification exactly",
          ],
        },
      ],
    };
    const loose = validatePlan(plan, { intent: "Go service models", granularity: "standard" });
    expect(loose.issues.some((issue) => issue.code === "missing_verifiable_ac")).toBe(false);
    const strict = validatePlan(plan, {
      intent: "Go service models",
      granularity: "standard",
      strictCriteria: true,
    });
    const issue = strict.issues.find((candidate) => candidate.code === "missing_verifiable_ac");
    expect(issue?.message).toContain("JSON tags match API specification exactly");
    expect(issue?.message).toMatch(/names no produced artifact path or declared check/i);
  });

  it("accepts the checkout's own declared check command, including `make check` (suite 10 / F-250)", () => {
    // Measured 2026-12-11 on suite 10's `s10r20`: `textstats` declares exactly one check — `make check` via
    // the root Makefile — and the planner's leaves that named it were refused `missing_verifiable_ac`,
    // because the pattern knew `npm test`, `pytest` and `cargo test` but not `make check`. The lead retried
    // five times and stopped at its budget with no plan (BOARD F-250). The plan validator and the runner
    // must share one vocabulary: a check the runner resolves is evidence a criterion can be judged against.
    for (const criterion of [
      "`make check` exits 0.",
      "`just check` exits 0.",
      "`./run-tests.sh` exits 0.",
      "`npm test` passes.",
      "`pytest` passes.",
    ]) {
      expect(hasVerifiableAcceptanceCriterion([criterion]), criterion).toBe(true);
    }
    // The control: prose that names no observable result is still refused.
    expect(hasVerifiableAcceptanceCriterion(["looks good"])).toBe(false);
  });

  it("accepts an acceptance criterion that names a produced technical artifact", () => {
    // The verifiable-criterion check must not require one ecosystem's test command: a criterion that
    // names a produced artifact of the build is as verifiable as a passing test run.
    const plan: PlannedProject = {
      work_items: [
        { title: "Ingest phase", description: "Container", priority: 0 },
        {
          title: "Emit the daily metrics artifact",
          description:
            "Extend the existing pipeline so the daily job renders the metrics artifact the downstream consumer reads, keeping the current schema documented beside the code and a reviewer checklist linked to the project requirements so another person can inspect the result independently.",
          priority: 1,
          parent_ref: "Ingest phase",
          acceptance_criteria: [
            "artifact exists at dist/metrics.json and is produced by the pipeline run",
          ],
        },
      ],
    };
    expect(
      validatePlan(plan, {
        intent: "Extend the metrics pipeline",
        granularity: "standard",
        mode: "incremental",
      }).ok,
    ).toBe(true);
  });

  it("rejects leaves that pack too many files", () => {
    const description =
      "Implement a.tsx, b.ts, c.ts, and d.ts in the linked repository with full AGENTS.md context, wiring, and checks before closure of this leaf.".repeat(2);
    const plan: PlannedProject = {
      work_items: [
        { title: "Phase 1", description: "Container", priority: 0 },
        {
          title: "Pack files",
          description,
          priority: 1,
          parent_ref: "Phase 1",
          acceptance_criteria: ["npm test succeeds"],
        },
      ],
    };
    const result = validatePlan(plan, { intent: "tiny", granularity: "standard", mode: "incremental" });
    expect(result.issues.some((issue) => issue.code === "overweight_files")).toBe(true);
  });

  it("stub expansion meets the fine per-phase budget", () => {
    const phase = { title: "REST API", description: "Phase", priority: 0 };
    const extra = expandPhaseLeavesStub(phase, "Build a REST API with tests", "fine", [phase]);
    expect(extra.length).toBeGreaterThanOrEqual(15);
    const plan: PlannedProject = { work_items: [phase, ...extra] };
    const result = validatePlan(plan, {
      intent: "Build a REST API with tests",
      granularity: "fine",
      mode: "incremental",
    });
    expect(result.ok).toBe(true);
  });

  it("drops thin leaves but keeps overweight leaves for recursive split", () => {
    const description =
      "Implement a.tsx, b.ts, c.ts, and d.ts in the linked repository with full AGENTS.md context, wiring, and checks before closure of this leaf.".repeat(
        2,
      );
    const plan: PlannedProject = {
      work_items: [
        { title: "Phase 1", description: "Container", priority: 0 },
        { title: "Thin", description: "nope", priority: 1, parent_ref: "Phase 1" },
        {
          title: "Fat",
          description,
          priority: 2,
          parent_ref: "Phase 1",
          acceptance_criteria: ["npm test succeeds"],
        },
      ],
    };
    const cleaned = dropInvalidLeaves(plan);
    expect(cleaned.work_items.map((item) => item.title)).toEqual(["Phase 1", "Fat"]);
  });

  it("recursively expands until the complexity budget holds", async () => {
    const { expandUntilBudget } = await import("../../src/delegator/expand-phase-leaves.js");
    const plan: PlannedProject = {
      work_items: [
        { title: "Phase 1", description: "Container", priority: 0 },
        {
          title: "Nested module",
          description: "Nested container that still needs leaves under the complexity budget.",
          priority: 1,
          parent_ref: "Phase 1",
        },
      ],
    };
    const expanded = await expandUntilBudget({
      plan,
      intent: "Build a REST API with tests and docs",
      granularity: "fine",
      mode: "greenfield",
    });
    const result = validatePlan(expanded, {
      intent: "Build a REST API with tests and docs",
      granularity: "fine",
      mode: "greenfield",
    });
    expect(result.ok).toBe(true);
    expect(result.leafCount).toBeGreaterThanOrEqual(15);
  });

  it("recursively splits overweight leaves into nested micro-tasks", async () => {
    const { expandUntilBudget } = await import("../../src/delegator/expand-phase-leaves.js");
    const description =
      "Implement src/a.tsx, src/b.ts, src/c.ts, and src/d.ts in the linked repository with full context, wiring, and checks before closure of this leaf.".repeat(
        2,
      );
    const plan: PlannedProject = {
      work_items: [
        { title: "Phase 1", description: "Container", priority: 0 },
        {
          title: "Pack files",
          description,
          priority: 1,
          parent_ref: "Phase 1",
          acceptance_criteria: ["npm test succeeds"],
        },
      ],
    };
    const expanded = await expandUntilBudget({
      plan,
      intent: "tiny feature",
      granularity: "standard",
      mode: "incremental",
    });
    const leaves = expanded.work_items.filter(
      (item) => !expanded.work_items.some((other) => other.parent_ref === item.title),
    );
    expect(leaves.every((leaf) => !isOverweightPlannedLeaf(leaf))).toBe(true);
    expect(expanded.work_items.some((item) => item.parent_ref === "Pack files")).toBe(true);
  });

  it("sets a higher total leaf floor for fine greenfield intents", () => {
    const budget = complexityBudget(
      "canvas, upload, optimiser, tests, wiki, CI, and audit",
      "fine",
      5,
    );
    expect(budget.minLeavesPerPhase).toBe(15);
    expect(budget.minTotalLeaves).toBeGreaterThanOrEqual(75);
  });
});
