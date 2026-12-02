import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { baselineBefore } from "../../src/application/pm/baseline-checks.js";
import { createTestContext, type TestContext } from "../helpers/test-context.js";

describe("baselineBefore", () => {
  let ctx: TestContext | undefined;
  afterEach(() => {
    ctx?.cleanup();
    ctx = undefined;
  });

  it("keeps paths from earlier leaves when the latest audit only records checks", () => {
    ctx = createTestContext("kampaku-baseline-history-");
    const project = createProject(ctx.store, { slug: "baseline", name: "Baseline", status: "active" } as never);
    const lead = ctx.agentStore.getKampakuAgent();
    const now = new Date().toISOString();
    const workItemId = "2e4fc1b4-3a3c-4c8d-9a0e-1c748b64ec73";
    ctx.pmStore.createWorkItem({
      id: workItemId,
      projectId: project.id,
      title: "Audit prior leaf changes",
      status: "in_progress",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: lead.id,
      assignedByAgentId: lead.id,
      acceptanceCriteria: [],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });

    const addJob = (id: string, output: Record<string, unknown>) => {
      ctx!.store.createJob({ id, taskId: `task-${id}`, status: "leased", leaseId: `lease-${id}`, capabilities: ["code.agent"], input: {} });
      ctx!.store.submitJobResult({ jobId: id, leaseId: `lease-${id}`, status: "succeeded", output, finishedAt: now });
      ctx!.journalStore.append({
        projectId: project.id,
        workItemId,
        kind: "completion_report",
        title: `Completed ${id}`,
        body: "completed",
        refType: "job",
        refId: id,
        occurredAt: now,
      });
    };

    addJob("earlier-leaf", { filesChanged: ["tests/test_words.py"], checkResults: { test: true } });
    addJob("latest-audit", { checkResults: { test: true } });

    expect(baselineBefore(ctx, project.id, "current-job")).toMatchObject({
      checkResults: { test: true },
      changedPaths: ["tests/test_words.py"],
    });
  });
});
