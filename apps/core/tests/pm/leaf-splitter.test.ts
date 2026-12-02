import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { ensureLeafSplitWorkItem, isOverweightLeaf } from "../../src/application/pm/leaf-splitter.js";
import { createProject } from "../../src/application/projects.js";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";
import { parseCriterionChecks } from "../../src/application/pm/criterion-checks.js";

describe("leaf splitter", () => {
  let dataDir: string;
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
  });

  it("splits an overweight leaf into children with a bounded file budget", () => {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-split-"));
    const { db } = createDb(join(dataDir, "t.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const project = createProject(store, { slug: "demo", name: "Demo", status: "active" });
    const now = new Date().toISOString();
    const id = uuidv4();
    const item = pmStore.createWorkItem({
      id,
      projectId: project.id,
      title: "Build feature",
      description:
        "Create src/a.ts, src/b.ts, src/c.ts, and src/d.ts with full context, AGENTS.md conventions, and verification notes so the worker does not pack an entire feature into one session.",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: ["npm test succeeds", "npm run build succeeds", "npm run test:e2e succeeds"],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });

    expect(isOverweightLeaf(item)).toBe(true);
    ensureLeafSplitWorkItem(pmStore, agentStore, store, item);
    const children = pmStore.listWorkItemsByProject(project.id).filter((row) => row.parentId === id);
    expect(children.length).toBeGreaterThanOrEqual(2);
    expect(children.every((child) => !isOverweightLeaf(child))).toBe(true);
  });

  it("carries parent criteria with no artifact path into every slice", () => {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-split-shared-criteria-"));
    const { db } = createDb(join(dataDir, "t.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const project = createProject(store, { slug: "demo", name: "Demo", status: "active" });
    const now = new Date().toISOString();
    const id = uuidv4();
    const sharedCriterion = "The public API returns the same result for equivalent inputs.";
    const item = pmStore.createWorkItem({
      id,
      projectId: project.id,
      title: "Build feature",
      description:
        "Create src/a.ts, src/b.ts, src/c.ts, and src/d.ts. Do not modify src/legacy.ts.",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: [sharedCriterion, "The file exists at src/a.ts."],
      frozenPaths: ["src/legacy.ts"],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });

    ensureLeafSplitWorkItem(pmStore, agentStore, store, item);
    const children = pmStore.listWorkItemsByProject(project.id).filter((row) => row.parentId === id);
    expect(children.length).toBeGreaterThan(1);
    expect(children.every((child) => child.acceptanceCriteria.includes(sharedCriterion))).toBe(true);
    expect(children.some((child) => child.acceptanceCriteria.includes("The file exists at src/a.ts."))).toBe(true);
    expect(children.every((child) => child.frozenPaths.includes("src/legacy.ts"))).toBe(true);
    expect(
      children.every((child) => !child.acceptanceCriteria.some((criterion) => criterion.includes("src/legacy.ts"))),
    ).toBe(true);
  });

  it("keeps a parent declaration criterion verifiable when a split check skips the missing declaration", () => {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-split-declaration-"));
    const { db } = createDb(join(dataDir, "t.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const project = createProject(store, { slug: "textstats", name: "Textstats", status: "active" });
    const now = new Date().toISOString();
    const id = uuidv4();
    const declarationCriterion = "pyproject.toml declares [project.scripts] with a textstats entry point.";
    const testCriterion = "tests/test_entrypoint.py verifies the textstats console entry point.";
    const item = pmStore.createWorkItem({
      id,
      projectId: project.id,
      title: "Package and console-script entry point",
      description:
        "Create src/textstats/__init__.py, src/textstats/words.py, src/textstats/cli.py, tests/test_entrypoint.py, and pyproject.toml. Do not edit src/textstats/legacy.py.",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: [declarationCriterion, testCriterion],
      frozenPaths: ["src/textstats/legacy.py"],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });

    ensureLeafSplitWorkItem(pmStore, agentStore, store, item);
    const slices = pmStore.listWorkItemsByProject(project.id).filter((row) => row.parentId === id);
    expect(slices.length).toBeGreaterThan(1);
    expect(slices.every((slice) => slice.frozenPaths.includes("src/textstats/legacy.py"))).toBe(true);
    expect(slices.every((slice) => !slice.description.includes("src/textstats/legacy.py"))).toBe(true);
    // The splitter's generated tests may skip while the declaration is absent. This parent criterion is shared
    // across the slices, and its verification stays a human artifact decision instead of inheriting that green skip.
    expect(slices.every((slice) => slice.acceptanceCriteria.includes(declarationCriterion))).toBe(true);
    expect(
      parseCriterionChecks([{ id: "ac-declaration", text: declarationCriterion }])[0],
    ).toMatchObject({ kind: "manual", automated: false, verifier: "request_review" });
    expect(slices.filter((slice) => slice.acceptanceCriteria.includes(testCriterion))).toHaveLength(1);
  });
});
