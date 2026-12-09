import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadConfig } from "../../src/config.js";
import { decomposeIntent } from "../../src/delegator/decompose-intent.js";
import { normalizePlanShape, parsePlannedProject } from "../../src/delegator/types.js";
import { createProject } from "../../src/application/projects.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **A plan the schema documents is accepted, and a refusal names the shape it got (BOARD F-218).**
 *
 * Measured 2026-12-09 on suite 21's `s21r13`, beat 4. The lead tried five times to persist an upgrade work
 * order; every attempt was refused with `path: ["work_items"], expected array, received undefined`, and the
 * answer that was correct and complete had no work order behind it. The refusal named the key but neither the
 * shape the model sent nor the repair — so the next attempt made the same mistake.
 *
 * Two halves are locked here:
 *   1. the documented shape and its lossless neighbours (a top-level array, a single item object) parse;
 *   2. a response that carries no items is asked to correct itself **once**, and is refused only when that
 *      also fails.
 */
describe("a plan the schema documents", () => {
  const dirs: string[] = [];

  afterEach(() => {
    dirs.splice(0).forEach((dir) => rmSync(dir, { recursive: true, force: true }));
  });

  function config() {
    const dataDir = mkdtempSync(join(tmpdir(), "kampaku-f218-plan-"));
    dirs.push(dataDir);
    return loadConfig({
      dataDir,
      dbPath: join(dataDir, "kampaku.db"),
      workspaceRoot: join(dataDir, "workspace"),
      agentMode: "stub",
      plannerMode: "llm",
    });
  }

  const item = {
    title: "Upgrade chalk",
    description: "Move the pinned dependency and report its version delta and API usage.",
    acceptance_criteria: ["package.json names the upgraded version and npm test exits 0."],
  };

  it("accepts the documented object with a work_items array", () => {
    const parsed = parsePlannedProject({ work_items: [item] });
    expect(parsed.work_items).toHaveLength(1);
    expect(parsed.work_items[0]?.title).toBe("Upgrade chalk");
  });

  it("accepts the same items sent as a top-level array", () => {
    const parsed = parsePlannedProject([item]);
    expect(parsed.work_items).toHaveLength(1);
    expect(normalizePlanShape([item])).toEqual({ work_items: [item] });
  });

  it("accepts one item object where the array belongs", () => {
    const parsed = parsePlannedProject({ work_items: item });
    expect(parsed.work_items).toHaveLength(1);
  });

  it("refuses a response with no items, and names the shape it got and the repair", () => {
    expect(() => parsePlannedProject({ project: { name: "maint-cli", slug: "maint-cli" }, tasks: [item] }))
      .toThrow(/"work_items"/);
    try {
      parsePlannedProject({ project: { name: "maint-cli", slug: "maint-cli" }, tasks: [item] });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message).toContain("work_items");
      expect(message).toContain('{"work_items":');
      expect(message).toContain("project, tasks");
    }
  });

  it("asks the planner to correct the shape once, inside the same call", async () => {
    const cfg = config();
    const calls: Array<Array<{ role: string; content: string }>> = [];
    const broker = {
      isAvailable: async () => true,
      chat: async (messages: Array<{ role: string; content: string }>) => {
        calls.push(messages);
        if (calls.length === 1) {
          return {
            content: JSON.stringify({
              project: { name: "maint-cli", slug: "maint-cli" },
              tasks: [item],
            }),
          };
        }
        return {
          content: JSON.stringify({
            project: { name: "maint-cli", slug: "maint-cli" },
            work_items: [item],
          }),
        };
      },
    };

    const planned = await decomposeIntent({
      intent: "Upgrade chalk in maint-cli and report what changed.",
      projectSlug: "maint-cli",
      existingProjectName: "maint-cli",
      agents: [],
      config: cfg,
      broker: broker as never,
      granularity: "standard",
    });

    expect(calls, "one repair call, not a retry loop").toHaveLength(2);
    const repairPrompt = calls[1]?.map((message) => message.content).join("\n") ?? "";
    expect(repairPrompt, "the repair shows the model its own output").toContain("tasks");
    expect(repairPrompt, "and the repair it owes").toContain("work_items");
    expect(planned.plan.work_items).toHaveLength(1);
    expect(planned.plannerUsed).toBe("llm");
  });

  it("refuses a plan whose repair also carries no items, instead of pretending it planned", async () => {
    const cfg = config();
    let calls = 0;
    const broker = {
      isAvailable: async () => true,
      chat: async () => {
        calls += 1;
        return { content: JSON.stringify({ project: { name: "maint-cli", slug: "maint-cli" }, tasks: [item] }) };
      },
    };

    await expect(
      decomposeIntent({
        intent: "Upgrade chalk in maint-cli and report what changed.",
        projectSlug: "maint-cli",
        agents: [],
        config: cfg,
        broker: broker as never,
        granularity: "standard",
      }),
    ).rejects.toThrow(/work_items/);
    expect(calls, "exactly one repair attempt").toBe(2);
  });
});

describe("a blocker routed back to its own reporter", () => {
  let dataDir: string;

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it("is answerable by that reporter, even when its skills do not grant the blocker workflow", async () => {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f218-blocker-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    const skillStore = new SkillStore(db);
    const project = createProject(store, { slug: "maint-cli", name: "Maint CLI", status: "active" });
    const emperor = agentStore.getKampakuAgent();
    const lead = agentStore.createSubAgent({
      slug: "maint-cli-lead",
      name: "Maint CLI lead",
      role: "lead",
      parentId: emperor.id,
      responsibilities: "Repair the maintenance CLI.",
      systemPrompt: "You repair one legacy CLI checkout.",
    } as never);

    const blocker = blockageStore.report({
      reportedByAgentId: lead.id,
      description: "The planner cannot persist the upgrade work order.",
      projectId: project.id,
    });

    // The routing is what it was: triage stays on the lead (its parent is the emperor).
    expect(blocker.recipientAgentId).toBe(lead.id);
    expect(blocker.status).toBe("pending");

    // The seat holding the blocker holds the tools to answer it, whatever its skills grant.
    const { toolsForAgent } = await import("../../src/agents/runtime/sub-agent-session.js");
    const granted = toolsForAgent({ skillStore, store, blockageStore }, lead.id).map((tool) => tool.function.name);
    expect(granted).toContain("resolve_blocker");
    expect(granted).toContain("convert_blocker_to_question");

    const resolved = blockageStore.resolve(blocker.id, "Take the decision: stay on the current version.", lead.id);
    expect(resolved.status).toBe("resolved");
  });
});
