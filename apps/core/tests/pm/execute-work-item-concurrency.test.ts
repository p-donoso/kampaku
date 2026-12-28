import { pathToFileURL } from "node:url";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { executeWorkItem } from "../../src/application/pm/execute-work-item.js";
import { createProject } from "../../src/application/projects.js";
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
 * **One leaf, one in-flight job.** Suite 25's `s25r45` beat 5 measured the lead queueing job
 * `815ff6f5` while job `e9e7f3f2` for the same leaf was still running. The duplicate later failed
 * `WORKER_NO_DELIVERABLES` with checks passing and left the leaf blocked instead of closed, even though
 * the first job had succeeded with its check green (F-288).
 */
describe("dispatch does not race two jobs for one work item", () => {
  let dataDir: string | undefined;

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = undefined;
  });

  function setup() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-dispatch-race-"));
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
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    const skillStore = new SkillStore(db);
    const journalStore = new JournalStore(db);
    questionStore.setBlockageStore(blockageStore);
    blockageStore.setQuestionStore(questionStore);
    return { store, pmStore, agentStore, questionStore, blockageStore, skillStore, journalStore, config };
  }

  it("refuses dispatch without a verified linked checkout", async () => {
    const deps = setup();
    const project = createProject(deps.store, { name: "Unlinked", status: "active" });
    const id = uuidv4();
    const now = new Date().toISOString();
    deps.pmStore.createWorkItem({
      id, projectId: project.id, title: "Write the service", description: "Create service.go.",
      status: "todo", priority: 0, sortOrder: 0, assigneeAgentId: deps.agentStore.getKampakuAgent().id,
      acceptanceCriteria: [], dependsOn: [], createdAt: now, updatedAt: now,
    });
    await expect(executeWorkItem({
      store: deps.store, pmStore: deps.pmStore, agentStore: deps.agentStore, skillStore: deps.skillStore,
      config: deps.config, questionStore: deps.questionStore, blockageStore: deps.blockageStore,
      journalStore: deps.journalStore,
    }, id)).rejects.toThrow("Repository access is unknown or unavailable");
    expect(deps.store.listJobs()).toHaveLength(0);
  });

  it("queues one job and refuses the concurrent second dispatch with CONFLICT", async () => {
    const deps = setup();
    const project = createProject(deps.store, { slug: "race-demo", name: "Race Demo", status: "active", repositories: [{ url: pathToFileURL(dataDir).href, role: "primary" }] });
    const leafId = uuidv4();
    const now = new Date().toISOString();
    deps.pmStore.createWorkItem({
      id: leafId,
      projectId: project.id,
      title: "Write the service",
      description: "Create service.go at the repository root.",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: deps.agentStore.getKampakuAgent().id,
      acceptanceCriteria: [],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });

    const run = () =>
      executeWorkItem(
        {
          store: deps.store,
          pmStore: deps.pmStore,
          agentStore: deps.agentStore,
          skillStore: deps.skillStore,
          config: deps.config,
          questionStore: deps.questionStore,
          blockageStore: deps.blockageStore,
          journalStore: deps.journalStore,
        },
        leafId,
      );

    const results = await Promise.allSettled([run(), run()]);
    const fulfilled = results.filter((result) => result.status === "fulfilled");
    const rejected = results.filter((result) => result.status === "rejected");
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(String((rejected[0] as PromiseRejectedResult).reason)).toMatch(/already (?:executing|being dispatched|has active job)|CONFLICT/i);
    expect(deps.store.listJobs()).toHaveLength(1);
    const jobId = (fulfilled[0] as PromiseFulfilledResult<{ jobId?: string }>).value.jobId;
    expect(jobId).toBeTruthy();
    expect(deps.pmStore.getWorkItem(leafId)?.jobId).toBe(jobId);
  });
});
