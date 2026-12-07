import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import {
  ACCEPT_OPTION,
  REJECT_OPTION,
  openManualEvidenceGates,
} from "../../src/application/pm/manual-evidence-gate.js";
import { loadConfig } from "../../src/config.js";
import { deriveFrozenPaths, freezeCoversPath } from "../../src/delegator/plan-validation.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **Two ways a leaf could not be done, from one run (BOARD F-192, F-193).**
 *
 * Suite 21's `s21r6` (2026-12-07) dispatched the leaf whose scope read *"Scope, exactly two files: 1. `src/duration.js`
 * — replace the three patterns … 2. `test/duration.test.js` …"* with
 * `["test/", "README.md", "package.json", "package-lock.json", "src/duration.js"]` frozen. The worker's write boundary
 * refused the file the leaf existed to change — correctly, per its own rule — and the job spent eleven iterations
 * writing a blocker no seat could clear. Then the closure raised its gate for that leaf, and offered *"Accepted — the
 * criterion is met"* as the recommended answer for a job that had landed **no file at all**.
 *
 * The first is a contradiction in the plan, and the plan is where it is caught. The second is a recommendation that
 * contradicts the evidence, and the gate is where that is caught.
 */
describe("a freeze never covers the leaf's own deliverable (suite 21 / s21r6)", () => {
  const leaf = {
    title: "Sum concatenated duration tokens in the parser and cover them with unit tests",
    description:
      "Diagnosis: src/duration.js dispatches through three fully anchored single-unit patterns, so \"1h30m\" matches " +
      "none of them. Scope, exactly two files:\n" +
      "1. src/duration.js — replace the three patterns with one token scan.\n" +
      "2. test/duration.test.js — add the combined-form cases.",
  };

  it("drops the frozen file the leaf was ordered to change", () => {
    const frozen = deriveFrozenPaths({
      ...leaf,
      acceptanceCriteria: ["The completion report names src/duration.js as the only file this leaf rewrote."],
      declared: ["README.md", "package.json", "src/duration.js"],
    });
    expect(frozen, "a plan that freezes the file it orders has contradicted itself").not.toContain("src/duration.js");
    expect(frozen, "the rest of the freeze stands").toContain("README.md");
  });

  it("drops a frozen directory that contains a deliverable", () => {
    // `test/` was on the measured list, and `test/duration.test.js` is half of the leaf's scope.
    const frozen = deriveFrozenPaths({
      ...leaf,
      acceptanceCriteria: [],
      declared: ["test/", "package.json", "src/"],
    });
    expect(frozen).not.toContain("test/");
    expect(frozen, "src/ contains the other deliverable too").not.toContain("src/");
  });

  it("keeps a freeze the leaf does not need to touch", () => {
    // The control: dropping every freeze would let a repair rewrite the README and package.json again.
    const frozen = deriveFrozenPaths({
      title: "Add the four combined-form cases to test/duration.test.js",
      description: "Add cases to test/duration.test.js only; the parser is another leaf's work.",
      acceptanceCriteria: [],
      declared: ["src/", "README.md", "package.json", "package-lock.json"],
    });
    expect(frozen).toContain("src/");
    expect(frozen).toContain("README.md");
  });

  it("compares path segments, not substrings", () => {
    expect(freezeCoversPath("src/", "src/duration.js")).toBe(true);
    expect(freezeCoversPath("src/duration.js", "src/duration.js")).toBe(true);
    expect(freezeCoversPath("src/duration.js", "src/duration.test.js")).toBe(false);
    expect(freezeCoversPath("README.md", "docs/README.md")).toBe(false);
  });
});

describe("a gate's recommendation follows the evidence (suite 21 / s21r6)", () => {
  let dataDir: string | undefined;
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-gate-recommendation-"));
    const config = loadConfig({ dataDir, dbPath: join(dataDir, "kampaku.db") });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const journalStore = new JournalStore(db, pmStore);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    questionStore.setBlockageStore(blockageStore);
    questionStore.setJournalStore(journalStore);
    blockageStore.setQuestionStore(questionStore);
    blockageStore.setJournalStore(journalStore);
    const project = createProject(store, { slug: "maint-cli", name: "maint-cli", status: "active" } as never);
    const lead = agentStore.getKampakuAgent();
    const now = new Date().toISOString();
    const leafId = "sum-concatenated-duration-tokens";
    pmStore.createWorkItem({
      id: leafId,
      projectId: project.id,
      title: "Sum concatenated duration tokens in the parser",
      status: "blocked",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: lead.id,
      assignedByAgentId: lead.id,
      acceptanceCriteria: ["src/duration.js parses 1h30m as 5400 and `npm test` exits 0."],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    } as never);
    return {
      pmStore,
      journalStore,
      questionStore,
      project,
      lead,
      workItem: pmStore.getWorkItem(leafId),
    };
  }

  function optionsOffered(
    f: ReturnType<typeof fixture>,
    jobLandedFiles: string[] | undefined,
  ): string[] {
    const opened = openManualEvidenceGates({
      workItem: f.workItem,
      journalStore: f.journalStore,
      questionStore: f.questionStore,
      askedByAgentId: f.lead.id,
      reason: "Acceptance criteria without evidence: ac-1.",
      refusedCriterionIds: ["ac-1"],
      jobLandedFiles,
    });
    const question = opened.questions[0];
    expect(question, "the criterion is asked").toBeDefined();
    const payload = JSON.parse(
      (question.question.match(/<kampaku-question>([\s\S]*)<\/kampaku-question>/) ?? [])[1] ?? "{}",
    ) as { options?: string[] };
    return payload.options ?? [];
  }

  it("recommends rejection when the job landed no file", () => {
    const f = fixture();
    expect(optionsOffered(f, [])).toEqual([REJECT_OPTION, ACCEPT_OPTION]);
  });

  it("recommends acceptance when the job landed a file, and when nothing is known", () => {
    // Both controls. A job that wrote something leaves a diff to read; a caller that knows nothing about the job must
    // keep the old order rather than guess at a rejection.
    expect(optionsOffered(fixture(), ["src/duration.js"])).toEqual([ACCEPT_OPTION, REJECT_OPTION]);
    expect(optionsOffered(fixture(), undefined)).toEqual([ACCEPT_OPTION, REJECT_OPTION]);
  });
});
