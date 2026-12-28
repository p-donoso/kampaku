import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { executeUpdateWorkItem } from "../../src/agents/runtime/tools/update-work-item.js";
import { createProject } from "../../src/application/projects.js";
import { createTestContext, type TestContext } from "../helpers/test-context.js";

/**
 * **A settled work item keeps its history.** Suite 25 `s25r46` beat 7 measured the lead using
 * `update_work_item` to retitle the completed Go slice/audit items into Node.js tasks ("Create
 * node-client/package.json", etc.) instead of creating a new plan. Their old jobs then mapped to new
 * titles and closure reused stale evidence (F-296).
 */
describe("settled work items keep their history", () => {
  let ctx: TestContext | undefined;
  afterEach(() => {
    ctx?.cleanup();
    ctx = undefined;
  });

  function seedItem(status: "done" | "cancelled") {
    ctx = createTestContext("kampaku-settled-wi-");
    const project = createProject(ctx.store, { slug: "settled-demo", name: "Settled Demo", status: "active" });
    const id = uuidv4();
    const now = new Date().toISOString();
    ctx.pmStore.createWorkItem({
      id,
      projectId: project.id,
      title: "Completed slice leaf",
      description: "The completed slice that already shipped.",
      status,
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: ["make check exits 0"],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });
    return { id, ctx };
  }

  it("refuses retitling or rewriting a done item as a different task", () => {
    const { id, ctx: context } = seedItem("done");
    expect(() =>
      executeUpdateWorkItem(context, { work_item_id: id, title: "Create node-client/index.js" }),
    ).toThrow(/settled|new plan|submit_intent/i);
    expect(() =>
      executeUpdateWorkItem(context, { work_item_id: id, description: "A brand new task." }),
    ).toThrow(/settled|new plan|submit_intent/i);
    expect(() => executeUpdateWorkItem(context, { work_item_id: id, status: "todo" })).toThrow(
      /settled|new plan|submit_intent/i,
    );
    expect(context.pmStore.getWorkItem(id)?.title).toBe("Completed slice leaf");
  });

  it("refuses setting in_progress by hand, so a leaf cannot be stuck without a goal and job", () => {
    ctx = createTestContext("kampaku-settled-wi-");
    const project = createProject(ctx.store, { slug: "stuck-demo", name: "Stuck Demo", status: "active" });
    const id = uuidv4();
    const now = new Date().toISOString();
    ctx.pmStore.createWorkItem({
      id,
      projectId: project.id,
      title: "Go module and layout",
      description: "Initialize the Go module and layout.",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: ["go build ./... exits 0"],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });
    expect(() => executeUpdateWorkItem(ctx!, { work_item_id: id, status: "in_progress" })).toThrow(
      /enter in_progress only when execution starts/i,
    );
    expect(ctx.pmStore.getWorkItem(id)?.status).toBe("todo");
  });

  it("refuses repurposing a cancelled item", () => {
    const { id, ctx: context } = seedItem("cancelled");
    expect(() =>
      executeUpdateWorkItem(context, { work_item_id: id, title: "Create node-client/package.json" }),
    ).toThrow(/settled|new plan|submit_intent/i);
  });
});
