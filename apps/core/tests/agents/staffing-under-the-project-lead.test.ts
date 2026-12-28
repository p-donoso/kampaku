import { describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { executeCreateSubAgent } from "../../src/agents/runtime/tools/create-sub-agent.js";
import { createTestContext } from "../helpers/test-context.js";

/**
 * **A specialist staffed for a project is a child of that project's lead, and carries its role's capability.**
 *
 * Measured 2026-12-11 on suite 03's `s03r20`: `pylib-lib-owner`, `pylib-qa` and `pylib-auditor` were created as
 * siblings of `pylib-lead` under the front office, and `pylib-qa` held only the thirteen workflow defaults while
 * the same run's Next.js seats got authored skills. The oracle asks for both: nested (or clearly scoped) seats,
 * and at least one appropriate skill per specialist (BOARD F-246, issues #205/#206).
 */
describe("staffing a project's specialist (suite 03 / F-246)", () => {
  it("nests a <project>-prefixed seat under the linked lead and grants its role's capability", () => {
    const context = createTestContext("kampaku-staffing-");
    try {
      // The catalog holds `qa-testing` in a bootstrapped instance; the test states it explicitly.
      context.skillStore.upsertSkill({
        slug: "qa-testing",
        name: "QA testing",
        description: "Runs and extends a repository's declared checks.",
        capabilities: ["test_execution"],
        tools: ["run_check"],
        promptFragment: "Run the repository's declared checks and report their evidence.",
      });
      const lead = context.agentStore.createSubAgent({
        slug: "pylib-lead",
        name: "Pylib Lead",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Lead the pylib project",
        systemPrompt: "Lead",
      });
      createProject(
        context.store,
        {
          slug: "pylib",
          name: "Pylib",
          status: "active",
          project_lead_slug: lead.slug,
        } as never,
        {},
        context.agentStore,
      );

      const result = executeCreateSubAgent(
        context.agentStore,
        context.skillStore,
        {
          slug: "pylib-qa",
          name: "Pylib QA",
          responsibilities: "Verification for the pylib library: runs the repository's declared checks.",
          system_prompt: "You verify pylib.",
        },
        context.store,
      );

      expect(result.created).toBe(true);
      const seat = context.agentStore.getAgentBySlugOrId("pylib-qa")!;
      expect(seat.parentId, "the specialist is a child of the project's lead").toBe(lead.id);
      expect(context.skillStore.listAgentSkills(seat.id)).toContain("qa-testing");
    } finally {
      context.cleanup();
    }
  });
});
