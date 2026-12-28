import { afterEach, describe, expect, it } from "vitest";
import { createTestContext, type TestContext } from "../helpers/test-context.js";
import { executeRequestPeerReview, executeSubmitPeerReview } from "../../src/agents/runtime/tools/peer-review.js";

describe("independent peer review", () => {
  let fixture: TestContext | undefined;
  afterEach(() => fixture?.cleanup());

  it("only permits the assigned reviewer to submit a review", () => {
    const f = fixture = createTestContext();
    const root = f.agentStore.getKampakuAgent();
    const add = (slug: string) => f.agentStore.createSubAgent({
      slug, name: slug, parentId: root.id, responsibilities: slug, systemPrompt: slug,
    });
    const author = add("author");
    const reviewer = add("reviewer");
    const other = add("other");
    const now = new Date().toISOString();
    const project = f.store.createProject({
      id: "review-project", slug: "review-project", name: "Review", status: "active",
      projectLeadAgentId: root.id, repositories: [], createdAt: now, updatedAt: now,
    } as never);
    const item = f.pmStore.createWorkItem({
      id: "review-item", projectId: project.id, title: "Architecture", status: "blocked",
      createdAt: now, updatedAt: now, priority: 0, sortOrder: 0, assigneeAgentId: author.id, acceptanceCriteria: [], dependsOn: [],
    } as never);
    const request = { agent_slug: author.slug, work_item_id: item.id, reviewer_agent_slug: reviewer.slug, scope: "Check design" };
    expect(() => executeRequestPeerReview(f.toolContext, { ...request, reviewer_agent_slug: author.slug })).toThrow(/different agent/);
    const { reviewId } = executeRequestPeerReview(f.toolContext, request);
    const submission = { review_id: reviewId, outcome: "approved" as const, findings: "Design matches the criteria." };
    expect(() => executeSubmitPeerReview(f.toolContext, { ...submission, agent_slug: other.slug })).toThrow(/assigned independent/);
    expect(() => executeSubmitPeerReview(f.toolContext, { ...submission, agent_slug: author.slug })).toThrow(/assigned independent/);
    expect(executeSubmitPeerReview(f.toolContext, { ...submission, agent_slug: reviewer.slug }).status).toBe("approved");
  });
});
