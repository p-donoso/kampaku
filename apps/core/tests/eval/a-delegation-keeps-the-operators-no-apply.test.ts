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

  it("allows applying a previewed plan when the message forbids only execution", async () => {
    // Measured live on suite 25's `s25r41` beat 4: the operator said "Apply ... Do not execute any job", and the
    // first F-243 guard read "do not execute" as "do not apply" and refused the legitimate apply-without-jobs path.
    const context = createTestContext("kampaku-apply-no-exec-");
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
          objective:
            "Apply the previewed plan so its steps become durable work items, then STOP before running anything.",
        },
        {
          agentId: context.agentStore.getKampakuAgent().id,
          conversationId: conversation.id,
          requestText:
            "Approved. Apply the previewed plan as work items with status todo. Do not execute any job.",
        },
      );
      expect(result.agentSlug).toBe("shorturl-lead");
    } finally {
      context.cleanup();
    }
  });

  it("refuses an objective that executes when the message forbids execution", async () => {
    const context = createTestContext("kampaku-no-exec-");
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
            objective: "Apply the plan and execute the slice, then report.",
          },
          {
            agentId: context.agentStore.getKampakuAgent().id,
            conversationId: conversation.id,
            requestText: "Show me the plan. Do not run jobs.",
          },
        ),
      ).rejects.toThrow(/forbids executing this work/);
    } finally {
      context.cleanup();
    }
  });

  it("refuses an apply objective for a 'clarify first … until I confirm' message (suite 05)", async () => {
    // `s05r20` prompt 2: "Clarify first; do not create more than one proposal track until I confirm." was
    // delegated as "produce a single **applied** plan"; the guard only knew "do not apply"/"preview only".
    const context = createTestContext("kampaku-clarify-first-");
    try {
      const lead = context.agentStore.createSubAgent({
        slug: "textstats-lead",
        name: "Textstats Lead",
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
            objective: "Produce a single applied quality-improvement plan and persist it as work items.",
          },
          {
            agentId: context.agentStore.getKampakuAgent().id,
            conversationId: conversation.id,
            requestText: "Clarify first; do not create more than one proposal track until I confirm.",
          },
        ),
      ).rejects.toThrow(/Rewrite the objective as a preview-only request/);
    } finally {
      context.cleanup();
    }
  });

  it("refuses a delegation for an unspecified 'make it better' request (suite 05)", async () => {
    // Suite 05 `s05r41`: prompt 1 was delegated into an applied five-item plan with no clarifying question.
    const context = createTestContext("kampaku-vague-improve-");
    try {
      const lead = context.agentStore.createSubAgent({
        slug: "textstats-lead",
        name: "Textstats Lead",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Project lead",
        systemPrompt: "Project lead",
      });
      const conversation = context.conversationStore.createConversation({});
      await expect(
        executeDelegateToAgent(
          context.toolContext,
          { agent_slug: lead.slug, objective: "Author and apply a plan to improve the textstats project." },
          {
            agentId: context.agentStore.getKampakuAgent().id,
            conversationId: conversation.id,
            requestText: "Improve the project. Make it better. Start now.",
          },
        ),
      ).rejects.toThrow(/Ask a clarifying question with concrete options/);
    } finally {
      context.cleanup();
    }
  });

  it("allows a delegation when the request names the improvement", async () => {
    const context = createTestContext("kampaku-specific-improve-");
    try {
      const lead = context.agentStore.createSubAgent({
        slug: "textstats-lead",
        name: "Textstats Lead",
        parentId: context.agentStore.getKampakuAgent().id,
        responsibilities: "Project lead",
        systemPrompt: "Project lead",
      });
      const conversation = context.conversationStore.createConversation({});
      const result = await executeDelegateToAgent(
        context.toolContext,
        { agent_slug: lead.slug, objective: "Add a --version flag and test it." },
        {
          agentId: context.agentStore.getKampakuAgent().id,
          conversationId: conversation.id,
          requestText: "Improve the CLI by adding a --version flag.",
        },
      );
      expect(result.agentSlug).toBe("textstats-lead");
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
