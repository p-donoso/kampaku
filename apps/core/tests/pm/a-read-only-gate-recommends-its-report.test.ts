import { describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { v4 as uuidv4 } from "uuid";
import {
  ACCEPT_OPTION,
  REJECT_OPTION,
  openManualEvidenceGateForCriterion,
} from "../../src/application/pm/manual-evidence-gate.js";
import { createProject } from "../../src/application/projects.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { createDb } from "../../src/persistence/db.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **The recommendation follows *why* nothing landed (BOARD F-205).**
 *
 * F-193 taught the gate that a job which landed nothing should recommend rejection — right for a leaf that was allowed
 * to write and wrote nothing. It is exactly wrong for a leaf that was **forbidden** to write, and every read-only
 * reproduction leaf in suite 21 closes with criteria of the form *"the completion report states …"*.
 *
 * Measured on `s21r11` and `s21r12`: the job succeeded, the report held the analysis with line numbers, the criteria were
 * not provable by a tool, and the gate offered *"Rejected — the criterion is not met"* **first** — which the loop took,
 * twice. The second time the leaf ended `cancelled` behind a high-risk gate and the plan could not advance.
 */
describe("a gate on a read-only leaf recommends reading its report", () => {
  let dataDir: string;

  function setup() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-gate-recommendation-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const project = createProject(store, { slug: "maint-cli", name: "Maint CLI", status: "active" });
    const now = new Date().toISOString();
    const id = uuidv4();
    pmStore.createWorkItem({
      id,
      projectId: project.id,
      title: "Reproduce the defect on the unmodified checkout",
      description: "",
      acceptanceCriteria: [],
      frozenPaths: [],
      dependsOn: [],
      status: "blocked",
      priority: 1,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    });
    const agentStore = new AgentStore(db);
    return {
      journalStore: new JournalStore(db, pmStore),
      questionStore: new QuestionStore(db, agentStore, pmStore),
      lead: agentStore.getKampakuAgent(),
      workItem: { id, projectId: project.id, title: "Reproduce the defect on the unmodified checkout" },
    };
  }

  function optionsFor(input: { jobLandedFiles?: string[]; jobWasReadOnly?: boolean; jobReportPresent?: boolean }) {
    const { journalStore, questionStore, workItem, lead } = setup();
    const opened = openManualEvidenceGateForCriterion({
      workItem,
      criterion: {
        criterionId: "ac-3",
        text: "The completion report states that test/duration.test.js contains no assertion covering the compact form.",
      },
      journalStore,
      questionStore,
      askedByAgentId: lead.id,
      ...input,
    });
    rmSync(dataDir, { recursive: true, force: true });
    const text = `${opened.question?.question ?? ""}\n${(opened.question as { context?: string } | undefined)?.context ?? ""}`;
    const match = text.match(/"options":\s*\[([^\]]*)\]/);
    const options = match ? (JSON.parse(`[${match[1]}]`) as string[]) : [];
    return { options, context: text };
  }

  it("puts acceptance first for a read-only leaf that reported", () => {
    const { options, context } = optionsFor({ jobLandedFiles: [], jobWasReadOnly: true, jobReportPresent: true });
    expect(options[0]).toBe(ACCEPT_OPTION);
    expect(context, "and the gate says why the empty change set is expected").toMatch(/was \*\*read-only\*\*/i);
    expect(context).not.toMatch(/there is no diff to read/i);
  });

  it("keeps rejection first for a leaf that could write and did not", () => {
    const { options } = optionsFor({ jobLandedFiles: [], jobWasReadOnly: false, jobReportPresent: true });
    expect(options[0]).toBe(REJECT_OPTION);
  });

  it("keeps rejection first when there is no report at all", () => {
    const { options, context } = optionsFor({ jobLandedFiles: [], jobWasReadOnly: true, jobReportPresent: false });
    expect(options[0]).toBe(REJECT_OPTION);
    expect(context).toMatch(/no completion report/i);
  });

  it("accepts first when the job landed files", () => {
    const { options } = optionsFor({ jobLandedFiles: ["src/duration.js"], jobWasReadOnly: false, jobReportPresent: true });
    expect(options[0]).toBe(ACCEPT_OPTION);
  });
});
