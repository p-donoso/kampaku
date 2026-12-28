import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { ensureBlockerTriageWorkItem } from "../../src/application/pm/blocker-triage.js";
import { createProject } from "../../src/application/projects.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import type { AgentBlockageRecord } from "../../src/persistence/blockage-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **A blocker addressed to the emperor is the emperor's to answer, not a task (BOARD F-216).**
 *
 * `canExecuteBlockerTriage` refuses the `kampaku` seat by design — it holds the emperor's own tools and no blocker
 * workflow. A triage work item assigned to it was created anyway, and it sat `blocked` at the head of the plan forever:
 * `play` answered *"Blocker triage requires an assignee with blocker workflow tools"*, which no operator action clears,
 * and `s21r13` stopped with four leaves behind it.
 */
describe("a triage work item for the emperor's own seat", () => {
  let dataDir: string;

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  function setup() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-triage-emperor-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    const project = createProject(store, { slug: "maint-cli", name: "Maint CLI", status: "active" });
    const emperor = agentStore.getKampakuAgent();
    return { db, pmStore, agentStore, blockageStore, project, emperor };
  }

  function blocker(projectId: string, recipientAgentId: string, reporterAgentId: string): AgentBlockageRecord {
    return {
      id: uuidv4(),
      projectId,
      reportedByAgentId: reporterAgentId,
      recipientAgentId,
      description: "The reproduction leaf needs an emperor decision.",
      status: "pending",
      escalationPath: [reporterAgentId, recipientAgentId],
      createdAt: new Date().toISOString(),
    } as AgentBlockageRecord;
  }

  it("is not created for the emperor's seat", () => {
    const { pmStore, agentStore, blockageStore, project, emperor } = setup();
    const created = ensureBlockerTriageWorkItem(pmStore, agentStore, blockageStore, blocker(project.id, emperor.id, emperor.id));
    expect(created).toBeUndefined();
    expect(pmStore.listWorkItemsByProject(project.id)).toEqual([]);
  });

  it("is still created for a seat that can triage", () => {
    const { pmStore, agentStore, blockageStore, project, emperor } = setup();
    const lead = agentStore.createSubAgent({
      slug: "maint-cli-lead",
      name: "Maint CLI lead",
      role: "lead",
      parentId: emperor.id,
      responsibilities: "Repair the maintenance CLI and triage what blocks it.",
      systemPrompt: "You repair one legacy CLI checkout.",
    } as never);
    const created = ensureBlockerTriageWorkItem(pmStore, agentStore, blockageStore, blocker(project.id, lead.id, lead.id));
    expect(created?.title).toContain("Triage blocker");
    expect(created?.assigneeAgentId).toBe(lead.id);
  });
});
