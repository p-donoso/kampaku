import { pathToFileURL } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { executeWorkItem, latestCompletedJobId } from "../../src/application/pm/execute-work-item.js";
import { loadConfig } from "../../src/config.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **The job a completion names, read from the entry that names it (BOARD F-186).**
 *
 * Suite 21's run `s21r4` (2026-12-03) is the whole case. Job `72efab94` landed the fix — `src/duration.js` and
 * `test/duration.test.js`, `npm test` 12/12 — and every one of the leaf's six criteria carried an **accepted** manual
 * review in the journal. Yet `decideWorkItemClosure` answered `no_settled_job`, so no surface could close the leaf: not
 * the lead that verified it, not `projects closure --criterion`, not the operator's own override. Clearing the refusal
 * put the landed leaf back in `todo`, where the next step would have dispatched it again.
 *
 * The cause was not indecision. One completion writes **three** journal entries and the job's own is written first:
 *
 *   `refType: job`       `72efab94`      01:09:35
 *   `refType: work_item` `4d6ddfea`      01:13:50
 *   `refType: work_item` `4d6ddfea`      01:14:13
 *
 * `latestCompletedJobId` took the **latest** completion entry and returned its ref only if that ref was a job. The
 * latest entry is a report about the item, so it answered `undefined` — and the closure decision reported "no settled
 * job" about a leaf whose job had settled, which is exactly the reading that made a finished leaf unclosable.
 */

describe("the job a completion names (suite 21 / s21r4)", () => {
  let dataDir: string | undefined;

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-settled-job-"));
    const config = loadConfig({ dataDir, dbPath: join(dataDir, "kampaku.db") });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const skillStore = new SkillStore(db);
    const journalStore = new JournalStore(db, pmStore);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    questionStore.setBlockageStore(blockageStore);
    blockageStore.setQuestionStore(questionStore);
    const project = createProject(store, { slug: "maint-cli", name: "maint-cli", status: "active", repositories: [{ url: pathToFileURL(dataDir).href, role: "primary" }] } as never);
    const lead = agentStore.getKampakuAgent();
    return { store, pmStore, agentStore, skillStore, config, journalStore, questionStore, blockageStore, project, lead };
  }

  /** The three entries one completion of `s21r4`'s fix leaf left, in the order it left them. */
  function recordCompletion(
    journalStore: JournalStore,
    projectId: string,
    workItemId: string,
    jobId: string,
    at: { job: string; reports: string[] },
  ) {
    journalStore.append({
      projectId,
      workItemId,
      kind: "completion_report",
      title: "Completed: Implement compound duration parsing",
      body: "src/duration.js and test/duration.test.js changed; `npm test` 12/12.",
      refType: "job",
      refId: jobId,
    });
    for (const [index, occurredAt] of at.reports.entries()) {
      journalStore.append({
        projectId,
        workItemId,
        kind: "completion_report",
        title: `Report: Implement compound duration parsing (${index + 1})`,
        body: "`1h30m -> total: 1h 30m`",
        refType: "work_item",
        refId: workItemId,
      });
    }
    // `occurredAt` is assigned by the store, so the order above is the order it writes; the sorted read is what the
    // closure decision performs and is asserted below.
    void at.job;
  }

  it("finds the job when a report about the item came after it", () => {
    const f = fixture();
    const leafId = "4d6ddfea-b746-44b4-ba12-5e715f2c489b";
    const jobId = "72efab94-ff1d-4afd-a67c-4dd922dfdd11";
    f.pmStore.createWorkItem({
      id: leafId,
      projectId: f.project.id,
      title: "Implement compound duration parsing",
      status: "todo",
      priority: 3,
      sortOrder: 1,
      assigneeAgentId: f.lead.id,
      assignedByAgentId: f.lead.id,
      acceptanceCriteria: ["`npm test` exits 0 and its TAP summary is quoted verbatim."],
      dependsOn: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as never);
    recordCompletion(f.journalStore, f.project.id, leafId, jobId, {
      job: "2026-12-03T01:09:35.169Z",
      reports: ["2026-12-03T01:13:50.337Z", "2026-12-03T01:14:13.909Z"],
    });

    expect(
      latestCompletedJobId(f.journalStore, leafId),
      "the latest completion entry is a report about the item, not the job",
    ).toBe(jobId);
  });

  it("takes the most recent job when a leaf was dispatched more than once", () => {
    const f = fixture();
    const leafId = "leaf-dispatched-twice";
    f.pmStore.createWorkItem({
      id: leafId,
      projectId: f.project.id,
      title: "Implement compound duration parsing",
      status: "todo",
      priority: 3,
      sortOrder: 1,
      assigneeAgentId: f.lead.id,
      assignedByAgentId: f.lead.id,
      acceptanceCriteria: ["`npm test` exits 0."],
      dependsOn: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as never);
    recordCompletion(f.journalStore, f.project.id, leafId, "job-thirds", {
      job: "2026-12-03T01:00:00.000Z",
      reports: ["2026-12-03T01:00:01.000Z"],
    });
    recordCompletion(f.journalStore, f.project.id, leafId, "job-seconds", {
      job: "2026-12-03T02:00:00.000Z",
      reports: ["2026-12-03T02:00:01.000Z"],
    });

    expect(latestCompletedJobId(f.journalStore, leafId)).toBe("job-seconds");
  });

  it("never borrows a child's job for its container", () => {
    const f = fixture();
    const containerId = "container-phase-r";
    const childId = "child-l1";
    for (const [id, parentId, title] of [
      [containerId, undefined, "Phase R — Repair"],
      [childId, containerId, "L1 — Reproduce"],
    ] as const) {
      f.pmStore.createWorkItem({
        id,
        projectId: f.project.id,
        ...(parentId ? { parentId } : {}),
        title,
        status: "todo",
        priority: 3,
        sortOrder: parentId ? 2 : 1,
        assigneeAgentId: f.lead.id,
        assignedByAgentId: f.lead.id,
        acceptanceCriteria: ["Every child of this phase is done."],
        dependsOn: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      } as never);
    }
    // The anchor pulls a child's entries into the container's read; a container has no job of its own.
    recordCompletion(f.journalStore, f.project.id, childId, "job-child", {
      job: "2026-12-03T03:00:00.000Z",
      reports: [],
    });

    expect(latestCompletedJobId(f.journalStore, containerId)).toBeUndefined();
    expect(latestCompletedJobId(f.journalStore, childId)).toBe("job-child");
  });

  it("answers none when nothing completed, so silence never closes a leaf", () => {
    const f = fixture();
    const leafId = "leaf-never-ran";
    f.pmStore.createWorkItem({
      id: leafId,
      projectId: f.project.id,
      title: "Reproduce the refused compound duration",
      status: "todo",
      priority: 3,
      sortOrder: 1,
      assigneeAgentId: f.lead.id,
      assignedByAgentId: f.lead.id,
      acceptanceCriteria: ["`npm test` fails on the documented form."],
      dependsOn: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as never);

    expect(latestCompletedJobId(f.journalStore, leafId)).toBeUndefined();
    expect(latestCompletedJobId(undefined, leafId)).toBeUndefined();
  });
});

/**
 * **Work already done is not dispatched again.**
 *
 * One step past `s21r4`. Clearing a closure refusal leaves the item open until the decision lands, and when the
 * decision lands late the item reads `todo` with its change already in the tree — so `play` or a step queues the same
 * leaf a second time. On the run that measured F-186 that would have been a third job for a fix that had already
 * passed, which is the loop F-184 counted and this stops one turn earlier.
 */
describe("a leaf whose job already proves it is closed, not dispatched (suite 21 / s21r4)", () => {
  let dataDir: string | undefined;
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-settled-dispatch-"));
    const config = loadConfig({
      dataDir,
      dbPath: join(dataDir, "kampaku.db"),
      workspaceRoot: join(dataDir, "workspace"),
      agentMode: "stub",
      plannerMode: "stub",
    });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const skillStore = new SkillStore(db);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    const journalStore = new JournalStore(db, pmStore);
    questionStore.setBlockageStore(blockageStore);
    questionStore.setJournalStore(journalStore);
    blockageStore.setQuestionStore(questionStore);
    blockageStore.setJournalStore(journalStore);
    const project = createProject(store, { slug: "maint-cli", name: "maint-cli", status: "active", repositories: [{ url: pathToFileURL(dataDir).href, role: "primary" }] } as never);
    const lead = agentStore.getKampakuAgent();
    const now = new Date().toISOString();
    const leafId = `leaf-${Math.random().toString(36).slice(2, 10)}`;
    pmStore.createWorkItem({
      id: leafId,
      projectId: project.id,
      title: "Implement compound duration parsing",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: lead.id,
      assignedByAgentId: lead.id,
      acceptanceCriteria: ["`npm test` exits 0 and its TAP summary is quoted verbatim."],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    } as never);
    const ctx = {
      store,
      pmStore,
      agentStore,
      skillStore,
      config,
      questionStore,
      blockageStore,
      journalStore,
    };
    return { ...ctx, project, leafId };
  }

  function settle(f: ReturnType<typeof fixture>, passed: boolean) {
    f.store.createJob({
      id: "job-fix",
      taskId: "task-fix",
      status: "leased",
      leaseId: "lease-fix",
      capabilities: ["code.agent"],
      input: {},
    } as never);
    f.store.submitJobResult({
      jobId: "job-fix",
      leaseId: "lease-fix",
      status: "succeeded",
      output: { summary: "src/duration.js and test/duration.test.js changed", checkResults: { test: passed } },
      finishedAt: new Date().toISOString(),
    } as never);
    // The order one completion writes: the job's own entry first, then the report about the item.
    f.journalStore.append({
      projectId: f.project.id,
      workItemId: f.leafId,
      kind: "completion_report",
      title: "Completed: Implement compound duration parsing",
      body: "`npm test` 12/12",
      refType: "job",
      refId: "job-fix",
    });
    f.journalStore.append({
      projectId: f.project.id,
      workItemId: f.leafId,
      kind: "completion_report",
      title: "Report: Implement compound duration parsing",
      body: "`1h30m -> total: 1h 30m`",
      refType: "work_item",
      refId: f.leafId,
    });
  }

  it("closes the leaf and queues nothing when the settled job already proves it", async () => {
    const f = fixture();
    settle(f, true);

    const result = await executeWorkItem(f, f.leafId);

    expect(result.jobId, "no second job for a fix that already passed").toBeUndefined();
    expect(f.pmStore.getWorkItem(f.leafId)?.status).toBe("done");
    expect(f.store.listJobs().length, "nothing was queued").toBe(1);
    expect(
      f.journalStore.listAboutWorkItem(f.leafId, { kinds: ["completion_report"] }).some((entry) =>
        /Closed without a dispatch/.test(entry.title),
      ),
      "the journal says why nothing was dispatched",
    ).toBe(true);
  });

  it("still dispatches a leaf whose settled job left it open", async () => {
    // The control. Closing on any settled job would make a failed check unretryable.
    const f = fixture();
    settle(f, false);

    const result = await executeWorkItem(f, f.leafId);

    expect(result.jobId).toBeDefined();
    expect(f.pmStore.getWorkItem(f.leafId)?.status).toBe("in_progress");
  });
});
