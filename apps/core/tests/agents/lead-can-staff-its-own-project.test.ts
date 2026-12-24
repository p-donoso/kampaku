import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore, KAMPAKU_AGENT_ID } from "../../src/persistence/agent-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";
import { createProject } from "../../src/application/projects.js";
import { toolsForAgent } from "../../src/agents/runtime/sub-agent-session.js";
import { executeToolCall } from "../../src/agents/runtime/tools/index.js";
import type { KampakuToolContext, ToolRuntimeScope } from "../../src/agents/runtime/tools/index.js";

/**
 * **A project's linked lead can staff its own plan without a second emperor round-trip.**
 *
 * Measured 2026-12-22 on suite 25 `s25r53`: the lead authored its plan, created the project skills, and then
 * asked the emperor to create `s25r53-service` and `s25r53-cli`, because `create_sub_agent` was not in its
 * grant even though the dispatch handler already authorized linked leads. The round-trip consumed the
 * planning turn's remaining budget (F-323).
 */
describe("a linked lead staffs its own project", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("grants create_sub_agent to the linked lead and refuses it to a seat that leads nothing", async () => {
    dir = mkdtempSync(join(tmpdir(), "kampaku-lead-staffing-"));
    const workspaceRoot = join(dir, "workspace");
    mkdirSync(workspaceRoot, { recursive: true });
    const { db } = createDb(join(dir, "test.db"));
    const store = new Store(db);
    const agentStore = new AgentStore(db);
    const pmStore = new PmStore(db);
    const skillStore = new SkillStore(db);
    const ctx = { store, agentStore, pmStore, skillStore, config: { workspaceRoot } } as unknown as KampakuToolContext;
    const lead = agentStore.createSubAgent({
      slug: "demo-lead",
      name: "Demo Lead",
      parentId: KAMPAKU_AGENT_ID,
      responsibilities: "Lead the demo project.",
      systemPrompt: "Lead the demo project.",
    });
    const stranger = agentStore.createSubAgent({
      slug: "demo-other",
      name: "Other",
      parentId: KAMPAKU_AGENT_ID,
      responsibilities: "No container.",
      systemPrompt: "No container.",
    });
    const repoPath = join(dir, "demo-checkout");
    mkdirSync(repoPath, { recursive: true });
    const project = createProject(
      store,
      { name: "Demo", slug: "demo", repositories: [{ url: `file://${repoPath}` }] },
      { workspaceRoot },
    );
    store.updateProjectPlanning(project.id, { projectLeadAgentId: lead.id });

    const leadTools = toolsForAgent({ skillStore, store }, lead.id).map((tool) => tool.function.name);
    expect(leadTools).toContain("create_sub_agent");
    expect(toolsForAgent({ skillStore, store }, stranger.id).map((tool) => tool.function.name)).not.toContain(
      "create_sub_agent",
    );

    const scope: ToolRuntimeScope = { agentId: lead.id };
    const result = await executeToolCall(
      ctx,
      "create_sub_agent",
      JSON.stringify({
        slug: "demo-service",
        name: "Demo Service",
        responsibilities: "Own the demo service.",
        system_prompt: "Own the demo service.",
      }),
      scope,
      { allowed: new Set(leadTools), label: `agent "${lead.slug}"'s skill-granted toolset` },
    );
    expect(result.output).toMatchObject({ slug: "demo-service", created: true });
    expect(agentStore.getAgentBySlugOrId("demo-service")?.parentId).toBe(lead.id);
  });
});
