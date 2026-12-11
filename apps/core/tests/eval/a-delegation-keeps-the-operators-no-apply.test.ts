import { describe, expect, it } from "vitest";
import { executeDelegateToAgent } from "../../src/agents/runtime/tools/delegate-to-agent.js";
import { createTestContext } from "../helpers/test-context.js";

/**
 * **The operator's "preview only" is not inverted at the delegation boundary.**
 *
 * Measured 2026-12-11 on suite 25's `s25r2` beat 4: *"Produce the plan preview and stop. Do not apply it, do not run
 * jobs"* was delegated as *"Author and APPLY a plan"*. The lead could not apply without an approval reference, called
 * `submit_intent` seven times, and the turn stopped at its budget with no plan and no gate (BOARD F-243).
 */
describe("a delegation keeps the operator's no-apply constraint (suite 25 / F-243)", () => {
  it("refuses an objective that applies when the message forbids it", async () => {
    const context = createTestContext("kampaku-no-apply-");
    try {
      const lead = context.agentStore.createSubAgent({
        slug: "shorturl-lead",
        name: "Short URL Lead",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Project lead",
        systemPrompt: "Project lead",
      });
      const conversation = context.conversationStore.createConversation({});

      await expect(
        executeDelegateToAgent(
          context.toolContext,
          {
            agent_slug: lead.slug,
            objective:
              "Author and APPLY a plan for the FIRST VERTICAL SLICE. APPLY the plan so steps are durable work items, then STOP before running anything.",
          },
          {
            agentId: context.agentStore.getKampakuAgent().id,
            conversationId: conversation.id,
            requestText:
              "Narrow this to one outcome: show me the plan for the first vertical slice only, before executing. Produce the plan preview and stop. Do not apply it, do not run jobs, do not mark anything done.",
          },
        ),
      ).rejects.toThrow(/Rewrite the objective as a preview-only request/);
    } finally {
      context.cleanup();
    }
  });

  it("allows a preview-only objective when the message asks for a preview", async () => {
    const context = createTestContext("kampaku-preview-only-");
    try {
      const lead = context.agentStore.createSubAgent({
        slug: "shorturl-lead",
        name: "Short URL Lead",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Project lead",
        systemPrompt: "Project lead",
      });
      const conversation = context.conversationStore.createConversation({});

      const result = await executeDelegateToAgent(
        context.toolContext,
        {
          agent_slug: lead.slug,
          objective: "Produce the plan preview for the first vertical slice and stop before applying it.",
        },
        {
          agentId: context.agentStore.getKampakuAgent().id,
          conversationId: conversation.id,
          requestText: "Show me the plan preview and stop. Do not apply it.",
        },
      );
      expect(result.agentSlug).toBe("shorturl-lead");
    } finally {
      context.cleanup();
    }
  });
});
