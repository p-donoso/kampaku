import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/persistence/db.js";
import { Store } from "../../src/persistence/store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { decideWorkItemClosure } from "../../src/application/pm/execute-work-item.js";
import { createProject } from "../../src/application/projects.js";

/**
 * **The dispatch's snapshot is what the closure's `git status` reading subtracts.**
 *
 * Measured 2026-12-10 on suite 13's `s13r20`: a job wrote only `src/textstats/words.py`, and the closure blocked it
 * `files_changed_out_of_scope` for `tests/test_slow.py` — an operator fixture that predated the plan and was never
 * committed. The fix has two halves and this tests the wire between them: `createGoalWithPlan` records
 * `preExistingPaths` in the job input at release, and `decideWorkItemClosure` reads that input and passes it to the
 * scope guard (BOARD F-254).
 */
describe("a pre-existing untracked fixture is not the job's change (suite 13 / F-254)", () => {
  let dataDir: string | undefined;
  let checkout: string | undefined;
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    if (checkout) rmSync(checkout, { recursive: true, force: true });
    dataDir = undefined;
    checkout = undefined;
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f254-data-"));
    checkout = mkdtempSync(join(tmpdir(), "kampaku-f254-checkout-"));
    execFileSync("git", ["init", "-q", checkout]);
    mkdirSync(join(checkout, "src", "textstats"), { recursive: true });
    mkdirSync(join(checkout, "tests"), { recursive: true });
    writeFileSync(join(checkout, "src", "textstats", "words.py"), "def words(text):\n    return []\n");
    execFileSync("git", ["-C", checkout, "add", "src/textstats/words.py"]);
    execFileSync("git", ["-C", checkout, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "baseline"]);
    // The operator's fixture: untracked and older than every job.
    writeFileSync(join(checkout, "tests", "test_slow.py"), "import time\n");
    // The job's own write, made after the snapshot the dispatch records.
    writeFileSync(join(checkout, "src", "textstats", "words.py"), "def words(text):\n    return text.split()\n");

    const config = loadConfig({ dataDir, dbPath: join(dataDir, "kampaku.db") });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const journalStore = new JournalStore(db, pmStore);
    const project = createProject(store, {
      slug: "textstats",
      name: "Textstats",
      status: "active",
      repositories: [{ url: `file://${checkout}`, role: "core" }],
    } as never);
    const lead = agentStore.getKampakuAgent();
    const now = new Date().toISOString();
    return { store, pmStore, agentStore, journalStore, project, lead, now };
  }

  function leafWithJob(
    f: ReturnType<typeof fixture>,
    id: string,
    jobId: string,
    input: Record<string, unknown>,
  ) {
    f.pmStore.createWorkItem({
      id,
      projectId: f.project.id,
      title: "Repair the word splitter",
      description: "Change src/textstats/words.py only.",
      status: "in_progress",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: f.lead.id,
      assignedByAgentId: f.lead.id,
      acceptanceCriteria: ["`make check` exits 0."],
      dependsOn: [],
      jobId,
      createdAt: f.now,
      updatedAt: f.now,
    });
    f.store.createJob({
      id: jobId,
      taskId: `task-${jobId}`,
      status: "leased",
      leaseId: `lease-${jobId}`,
      capabilities: ["code.agent"],
      input,
    });
    f.store.submitJobResult({
      jobId,
      leaseId: `lease-${jobId}`,
      status: "succeeded",
      output: {
        summary: "split on whitespace",
        checkResults: { test: true },
        filesChanged: ["src/textstats/words.py"],
      },
      finishedAt: f.now,
    });
  }

  it("closes when the job input records the fixture the checkout already had", () => {
    const f = fixture();
    leafWithJob(f, "leaf-recorded", "job-recorded", { preExistingPaths: ["tests/test_slow.py"] });
    const ctx = { store: f.store, pmStore: f.pmStore, journalStore: f.journalStore };
    expect(decideWorkItemClosure(ctx, "leaf-recorded").outcome).toBe("closed");
  });

  it("still blocks the same checkout when the job input has no snapshot (the control)", () => {
    const f = fixture();
    leafWithJob(f, "leaf-unrecorded", "job-unrecorded", {});
    const ctx = { store: f.store, pmStore: f.pmStore, journalStore: f.journalStore };
    const decision = decideWorkItemClosure(ctx, "leaf-unrecorded");
    expect(decision.outcome).toBe("refused");
    if (decision.outcome === "refused") {
      expect(decision.block.code).toBe("files_changed_out_of_scope");
      expect(decision.block.missing).toContain("tests/test_slow.py");
    }
  });
});
