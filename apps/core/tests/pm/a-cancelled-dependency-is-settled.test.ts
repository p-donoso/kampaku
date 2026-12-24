import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { dependsOnSatisfied, findNextExecutableWorkItem } from "../../src/application/pm/work-item-order.js";
import { createProject } from "../../src/application/projects.js";
import { createDb } from "../../src/persistence/db.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **A cancelled predecessor is a settled predecessor (BOARD F-204).**
 *
 * Suite 21's `s21r11`. The reproduction leaf's job succeeded; its two record-footprint criteria were answered *rejected*
 * by the loop's automatic answer, the product raised a high risk naming exactly that ("the leaf's structured ACs still
 * contain the two emperor-rejected criteria"), and the operator accepted the risk — after which the leaf read
 * `cancelled`. The fix leaf behind it names that leaf in `dependsOn`, so:
 *
 *     play → {"autoExecute":true,"nextWorkItemId":null}
 *     execution.nextStep.blockedReason → "Dependency tasks must be completed first."
 *
 * forever. `findNextExecutableWorkItem` built its candidate list from `listActiveWorkItems`, which drops settled items,
 * and then asked `dependsOnSatisfied` about **that same list** — so the cancelled dependency the check exists to count
 * as settled was not in it. The tree had one open leaf, ready to run, and nothing could release it.
 */
describe("a dependency settled by a cancelled leaf is satisfied", () => {
  let dataDir: string;

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  function setup() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-cancelled-dependency-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const project = createProject(store, { slug: "maint-cli", name: "Maint CLI", status: "active" });
    const now = new Date().toISOString();
    const trackId = uuidv4();
    pmStore.createWorkItem({
      id: trackId,
      projectId: project.id,
      title: "maintenance: compound duration rejected",
      description: "",
      acceptanceCriteria: [],
      frozenPaths: [],
      dependsOn: [],
      status: "in_progress",
      priority: 1,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    });
    return { store, pmStore, project, trackId, now };
  }

  function leaf(
    pmStore: PmStore,
    input: { projectId: string; trackId: string; title: string; status: string; dependsOn: string[]; sortOrder: number; now: string },
  ) {
    const id = uuidv4();
    pmStore.createWorkItem({
      id,
      projectId: input.projectId,
      parentId: input.trackId,
      title: input.title,
      description: "",
      acceptanceCriteria: [],
      frozenPaths: [],
      dependsOn: input.dependsOn,
      status: input.status as never,
      priority: 1,
      sortOrder: input.sortOrder,
      createdAt: input.now,
      updatedAt: input.now,
    });
    return id;
  }

  it("releases the fix leaf whose dependency was cancelled", () => {
    const { pmStore, project, trackId, now } = setup();
    const repro = leaf(pmStore, {
      projectId: project.id,
      trackId,
      title: "Reproduce the combined-duration parse defect",
      status: "cancelled",
      dependsOn: [],
      sortOrder: 0,
      now,
    });
    const fix = leaf(pmStore, {
      projectId: project.id,
      trackId,
      title: "Fix parseDuration to accept combined h/m/s components",
      status: "todo",
      dependsOn: [repro],
      sortOrder: 1,
      now,
    });

    const items = pmStore.listWorkItemsByProject(project.id);
    expect(dependsOnSatisfied(pmStore.getWorkItem(fix)!, items), "the record says the dependency settled").toBe(true);
    expect(findNextExecutableWorkItem(pmStore, project.id)?.id, "and the gate must find it").toBe(fix);
  });

  it("still refuses a leaf whose dependency is open", () => {
    const { pmStore, project, trackId, now } = setup();
    const repro = leaf(pmStore, {
      projectId: project.id,
      trackId,
      title: "Reproduce the defect",
      status: "todo",
      dependsOn: [],
      sortOrder: 0,
      now,
    });
    const fix = leaf(pmStore, {
      projectId: project.id,
      trackId,
      title: "Fix the defect",
      status: "todo",
      dependsOn: [repro],
      sortOrder: 1,
      now,
    });
    expect(findNextExecutableWorkItem(pmStore, project.id)?.id, "the earlier leaf runs first").toBe(repro);
    expect(findNextExecutableWorkItem(pmStore, project.id)?.id).not.toBe(fix);
  });
});
