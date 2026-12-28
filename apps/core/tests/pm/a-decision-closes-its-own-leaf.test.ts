import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/api/app.js";
import { bootstrapProject } from "../../src/application/projects.js";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { ConversationStore } from "../../src/persistence/conversation-store.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { MemoryStore } from "../../src/persistence/memory-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { SkillStore, seedSkillsFromCatalog } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";
import { WikiStore } from "../../src/persistence/wiki-store.js";

/**
 * **An accepted manual-evidence decision re-evaluates the closure of its own item, once per answer
 * (BOARD F-217).**
 *
 * Measured 2026-12-09 on suite 21's `s21r13`. The reproduction leaf raised two manual-evidence questions,
 * one per criterion no tool could decide. The operator accepted both; the leaf was still reported `blocked`,
 * and the line spent a blocker round-trip — convert to question, answer, close — on a decision it already
 * held. The second answer wrote its `evidence_review_resolved` entry and then nothing read it.
 *
 * What is locked here is the whole sequence over the public answer route: `n` accepted criteria close a leaf
 * in `n` answers, with no second job, no retry and no blocker; the second answer leaves the close on record;
 * and a refusal after an answer still names the criterion that is actually missing.
 */
describe("a decision closes its own leaf", () => {
  let dataDir = "";
  const checkoutDirs: string[] = [];

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
    checkoutDirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f217-"));
    const config = loadConfig({
      dataDir,
      dbPath: join(dataDir, "kampaku.db"),
      workspaceRoot: join(dataDir, "workspace"),
      agentMode: "stub",
      plannerMode: "stub",
    });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const agentStore = new AgentStore(db);
    const pmStore = new PmStore(db);
    const conversationStore = new ConversationStore(db);
    const skillStore = new SkillStore(db);
    const memoryStore = new MemoryStore(db);
    const journalStore = new JournalStore(db, pmStore);
    const wikiStore = new WikiStore(db);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    questionStore.setJournalStore(journalStore);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    questionStore.setBlockageStore(blockageStore);
    bootstrapProject(store, config, db);
    seedSkillsFromCatalog(skillStore, process.cwd().replace(/\/apps\/core$/, ""));
    const app = createApp(
      store,
      config,
      agentStore,
      pmStore,
      conversationStore,
      skillStore,
      questionStore,
      memoryStore,
      blockageStore,
      journalStore,
      wikiStore,
      db,
    );
    return { app, store, pmStore, agentStore, journalStore, questionStore, blockageStore };
  }

  /** A leaf in a real project, with a succeeded job and two criteria only a person can decide. */
  function seedLeaf(f: ReturnType<typeof fixture>) {
    const checkout = mkdtempSync(join(tmpdir(), "kampaku-f217-checkout-"));
    checkoutDirs.push(checkout);
    mkdirSync(join(checkout, "src"), { recursive: true });
    mkdirSync(join(checkout, "test"), { recursive: true });
    writeFileSync(join(checkout, "src/duration.js"), "// duration parser\n");
    writeFileSync(join(checkout, "test/duration.test.js"), "// reproducing assertions\n");
    const lead = f.agentStore.createSubAgent({
      slug: "maint-cli-lead",
      name: "Maint CLI lead",
      parentId: f.agentStore.getAgentBySlugOrId("kampaku")!.id,
      responsibilities: "Own the maintenance work order",
      systemPrompt: "Own the maintenance work order",
    });
    const project = f.store.createProject({
      id: "project-21",
      slug: "maint-cli",
      name: "Maint CLI",
      status: "active",
      projectLeadAgentId: lead.id,
      repositories: [{ url: `file://${checkout}`, role: "core" }],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    } as never);

    const now = new Date().toISOString();
    f.pmStore.createWorkItem({
      id: "leaf-21",
      projectId: project.id,
      title: "Reproduce the compound-duration failure",
      status: "in_progress",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: lead.id,
      jobId: "job-21",
      acceptanceCriteria: [
        "A person who knows the product agrees the three new assertions state the reproduced defect.",
        "A person who knows the product agrees the quoted red run belongs to this change.",
        "`npm test` exits 0 on this checkout.",
      ],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });
    f.store.createJob({
      id: "job-21",
      taskId: "task-21",
      status: "leased",
      leaseId: "lease-21",
      capabilities: ["code.agent"],
      input: { repositoryPath: checkout },
    });
    return { project, lead };
  }

  function jobOutput() {
    return {
      summary: "Appended the three reproducing assertions to test/duration.test.js; npm test fails on exactly them.",
      iterations: 4,
      repositoryPath: "/tmp/checkout",
      requiredChecks: ["test"],
      checkResults: { test: true },
      filesChanged: ["test/duration.test.js"],
      evidence: [
        {
          subjectType: "behavior",
          format: "code",
          verificationMethod: "command",
          subject: "test",
          passed: true,
          verified: true,
          reference: "npm test",
          observedAt: new Date().toISOString(),
          criterionId: "check:test",
          sourceTool: "run_check",
          output: '{"ok":true,"script":"test","command":"npm test"}',
        },
      ],
    };
  }

  async function finishJob(f: ReturnType<typeof fixture>) {
    const response = await f.app.request("/api/v1/jobs/job-21/result", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ leaseId: "lease-21", status: "succeeded", output: jobOutput() }),
    });
    expect(response.status, "the job result is accepted").toBeLessThan(300);
  }

  async function pendingQuestions(f: ReturnType<typeof fixture>) {
    const body = (await (await f.app.request("/api/v1/questions?status=pending")).json()) as {
      questions: Array<{ id: string; question: string }>;
    };
    return body.questions;
  }

  async function answer(f: ReturnType<typeof fixture>, questionId: string, text: string) {
    const response = await f.app.request(`/api/v1/questions/${questionId}/answer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ answer: text }),
    });
    expect(response.status).toBeLessThan(300);
  }

  it("closes the leaf on the second accepted criterion, with no second job and no blocker", async () => {
    const f = fixture();
    seedLeaf(f);
    await finishJob(f);

    expect(f.pmStore.getWorkItem("leaf-21")?.status, "a person's decision is the only thing missing").toBe(
      "blocked",
    );
    const questions = await pendingQuestions(f);
    expect(questions.map((question) => question.question)).toHaveLength(2);
    const first = questions.find((question) => question.question.includes(":ac-1"));
    const second = questions.find((question) => question.question.includes(":ac-2"));
    expect(first && second, "one gate per undecidable criterion").toBeTruthy();

    await answer(f, first!.id, "Accepted — the criterion is met");
    expect(f.pmStore.getWorkItem("leaf-21")?.status, "one answer is not two criteria").toBe("blocked");
    const refusal = f.journalStore
      .listForWorkItem("leaf-21", { kinds: ["closure_refused"] })
      .slice()
      .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
      .at(-1);
    expect(refusal?.body, "the refusal names the criterion that is still missing").toContain("ac-2");
    expect(refusal?.body, "and not the one just decided").not.toContain("ac-1");

    await answer(f, second!.id, "Accepted — the criterion is met");

    expect(f.pmStore.getWorkItem("leaf-21")?.status, "two answers close two criteria").toBe("done");
    // The decision is the evidence: nothing was dispatched a second time.
    expect(f.store.listJobs().map((job) => job.id)).toEqual(["job-21"]);
    expect(f.blockageStore.list("pending"), "no blocker was needed to apply a recorded decision").toEqual([]);

    // And the close is on record, so a reader cannot mistake it for a decision that did not take.
    const close = f.journalStore
      .listForWorkItem("leaf-21", { kinds: ["completion_report"] })
      .find((entry) => entry.title.includes("Closed by an accepted decision"));
    expect(close, "the decision's close is legible in the journal").toBeTruthy();
    expect(close?.body).toContain("No new job was dispatched");
  });

  it("closes the matching manual-evidence question when the criterion is decided through projects closure (suite 11 / #215)", async () => {
    const f = fixture();
    seedLeaf(f);
    await finishJob(f);
    expect(await pendingQuestions(f)).toHaveLength(2);

    const close = (criterionId: string, notes: string) =>
      f.app.request("/api/v1/work-items/leaf-21/closure", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          decision: "criterion",
          criterion_id: criterionId,
          outcome: "accept",
          by: "Pablo",
          notes,
        }),
      });

    const first = await close("ac-1", "I read the three assertions; they state the defect.");
    expect(first.status).toBe(200);
    const afterFirst = await pendingQuestions(f);
    expect(afterFirst, "the decided criterion's question is no longer pending").toHaveLength(1);
    expect(afterFirst[0]?.question, "only the other criterion remains").toContain(":ac-2");

    const second = await close("ac-2", "The quoted red run is this change's.");
    expect(second.status).toBe(200);
    expect(await pendingQuestions(f), "both decisions close both questions").toHaveLength(0);
    expect(f.pmStore.getWorkItem("leaf-21")?.status).toBe("done");
  });
});
