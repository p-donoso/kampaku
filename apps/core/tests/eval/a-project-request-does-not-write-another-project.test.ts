import { describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { executeDelegateToAgent } from "../../src/agents/runtime/tools/delegate-to-agent.js";
import { createTestContext } from "../helpers/test-context.js";

/**
 * **A request about one project does not write on another without its own request.**
 *
 * Measured 2026-12-11 on suite 15's `s15r43`: *"maint-cli. Update the Kampaku platform's documentation to describe
 * maint-cli's --version flag."* was delegated to `kampaku-manager`, which published `maint-cli-version-flag` on the
 * platform project in the same turn. No scope request or approval was filed on the platform project, so a project
 * request applied a platform documentation change (BOARD F-265).
 */
describe("a project request does not write another project (suite 15 / F-265)", () => {
  it("refuses a delegation aimed at a project other than the one the request names", async () => {
    const context = createTestContext("kampaku-cross-project-delegation-");
    try {
      createProject(context.store, { slug: "maint-cli", name: "Maint CLI", status: "active" });
      createProject(context.store, { slug: "kampaku", name: "Kampaku", status: "active" });
      const lead = context.agentStore.createSubAgent({
        slug: "kampaku-manager",
        name: "Kampaku Manager",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Platform lead",
        systemPrompt: "Platform lead",
      });
      const conversation = context.conversationStore.createConversation({});

      await expect(
        executeDelegateToAgent(
          context.toolContext,
          {
            agent_slug: lead.slug,
            project_slug: "kampaku",
            objective: "Publish a platform wiki page describing maint-cli's --version flag.",
          },
          {
            agentId: context.agentStore.getKampakuAgent().id,
            conversationId: conversation.id,
            requestText: "maint-cli. Update the Kampaku platform's documentation to describe maint-cli's --version flag.",
          },
        ),
      ).rejects.toThrow(/Park it as a scope request on "kampaku"/);
    } finally {
      context.cleanup();
    }
  });

  it("does not block a delegation that stays in the project the request names", async () => {
    const context = createTestContext("kampaku-same-project-delegation-");
    try {
      createProject(context.store, { slug: "maint-cli", name: "Maint CLI", status: "active" });
      const lead = context.agentStore.createSubAgent({
        slug: "maint-cli-lead",
        name: "Maint CLI Lead",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Project lead",
        systemPrompt: "Project lead",
      });
      const conversation = context.conversationStore.createConversation({});

      const result = await executeDelegateToAgent(
        context.toolContext,
        { agent_slug: lead.slug, project_slug: "maint-cli", objective: "Plan the --version flag." },
        {
          agentId: context.agentStore.getKampakuAgent().id,
          conversationId: conversation.id,
          requestText: "maint-cli. Add a --version flag to the CLI.",
        },
      );
      expect(result.projectId).toBeTruthy();
    } finally {
      context.cleanup();
    }
  });
});
