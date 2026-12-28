import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { manualCriteriaAwaitingDecision, openManualEvidenceGates } from "../../src/application/pm/manual-evidence-gate.js";
import { loadConfig } from "../../src/config.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **A criterion the refusal names is a criterion somebody is asked about (BOARD F-187).**
 *
 * Suite 21's `s21r5` (2026-12-07) closed the leaf that landed the fix and then could not close the next one. The
 * refusal read `criteria_without_evidence: ac-1` — *"`src/duration.js` contains the compound-aware scan and no longer
 * dispatches solely through the three anchored regexes"* — and no question existed for `ac-1` anywhere: the journal
 * held one review request, for `ac-4`.
 *
 * Two readers had separated the leaf between them:
 *
 * - the **router** reads a criterion's wording and sent `ac-1` to the artifact route, so the gate's list — criteria
 *   routed `request_review` — did not contain it;
 * - `platformArtifactObservations` answers **presence only**, and deliberately never content, so `ac-1` produced no
 *   evidence either;
 * - the **closure gate** counted coverage and refused on `ac-1`.
 *
 * So the criterion was neither decidable by the platform nor asked of the operator, and the only way through was a
 * blind `projects closure <id> --criterion ac-1 --accept`. The refusal's own list is now an input to the gate: what
 * the gate counts as missing, the operator is asked about.
 */
describe("a criterion the refusal names is asked about (suite 21 / s21r5)", () => {
  let dataDir: string | undefined;
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-refused-criterion-gate-"));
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
    const leafId = "leaf-content-criterion";
    pmStore.createWorkItem({
      id: leafId,
      projectId: project.id,
      title: "Replace the anchored single-unit regexes with a compound-aware parseDuration",
      status: "blocked",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: lead.id,
      assignedByAgentId: lead.id,
      acceptanceCriteria: [
        "src/duration.js contains the compound-aware scan and no longer dispatches solely through the three anchored single-unit regexes.",
        "Only src/duration.js was modified in this leaf.",
      ],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    } as never);
    const workItem = pmStore.getWorkItem(leafId);
    return { store, pmStore, agentStore, journalStore, questionStore, project, lead, workItem };
  }

  it("asks about a criterion the router never called manual", () => {
    const f = fixture();
    // The reading before the fix: the router said these two are not a human decision, and nothing else was asked.
    expect(
      manualCriteriaAwaitingDecision(f.workItem, f.journalStore).map((criterion) => criterion.criterionId),
      "a content claim is not routed to a person, which is why the leaf deadlocked",
    ).toEqual(["ac-2"]);

    expect(
      manualCriteriaAwaitingDecision(f.workItem, f.journalStore, ["ac-1"]).map((criterion) => criterion.criterionId),
    ).toContain("ac-1");
  });

  it("raises the question the operator can answer, without spending a job", () => {
    const f = fixture();

    const opened = openManualEvidenceGates({
      workItem: f.workItem,
      journalStore: f.journalStore,
      questionStore: f.questionStore,
      askedByAgentId: f.lead.id,
      reason: "Acceptance criteria without evidence: ac-1.",
      refusedCriterionIds: ["ac-1"],
    });

    expect(opened.criteria).toContain("ac-1");
    expect(
      opened.questionsCreated,
      "one question per refused criterion, so the refusal has a surface",
    ).toBeGreaterThanOrEqual(1);
    const pending = f.questionStore.listPendingByProject?.(f.project.id) ?? f.questionStore.listPending?.() ?? [];
    expect(
      pending.some((question: { question?: string }) => /ac-1|criterion|acceptance/i.test(question.question ?? "")),
      "the gate is pending where the operator reads it",
    ).toBe(true);
  });

  it("does not re-ask a criterion the operator has already decided", () => {
    const f = fixture();
    openManualEvidenceGates({
      workItem: f.workItem,
      journalStore: f.journalStore,
      questionStore: f.questionStore,
      askedByAgentId: f.lead.id,
      reason: "Acceptance criteria without evidence: ac-1.",
      refusedCriterionIds: ["ac-1"],
    });

    expect(
      manualCriteriaAwaitingDecision(f.workItem, f.journalStore, ["ac-1"]).map((criterion) => criterion.criterionId),
      "a review is on record, so the question is not raised twice",
    ).not.toContain("ac-1");
  });
});
