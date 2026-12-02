import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { createProject } from "../../src/application/projects.js";
import { ensureLeafSplitWorkItem } from "../../src/application/pm/leaf-splitter.js";
import { loadConfig } from "../../src/config.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **A generated work item keeps the repository of the work it belongs to.**
 *
 * Four places create a work item without a plan: the leaf splitter (twice), the blocker triage, and the phase
 * auditor. Each wrote every other field it inherited — acceptance criteria, the freeze, the assignee — and
 * dropped the one that says which checkout the job is leased into. On a single-repository project that is
 * invisible, because the primary is the only repository there is.
 *
 * Measured 2026-11-26 on eval suite 20's second live run (`s20r2`), on a project linking `orders-service` and
 * `orders-client`. The client leaf *"repoint @acme/orders-service to the sibling checkout and lock it"* was
 * split into two slices; **slice 1 was dispatched into the service**, where it tried to write `..` and was
 * refused by the job's own boundary — `1136d654` failed `WORKER_INCOMPLETE_MUTATIONS` with
 * `"Refusing ..: the boundary is this job's own checkout (/…/orders-service)"`. A client step of a
 * cross-repository change executed against the wrong repository, and the refusal was correct: the defect was
 * upstream, in the item that lost its repository on the way through the splitter.
 *
 * So each case below is one generator, and the assertion is the same question asked of it: does the item it
 * created still know which repository it is work in?
 */
describe("a generated work item knows its repository", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function scenario() {
    root = mkdtempSync(join(tmpdir(), "kampaku-generated-repo-"));
    const service = join(root, "orders-service");
    const client = join(root, "orders-client");
    for (const dir of [service, client]) {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: dir, scripts: { test: "node --test test/*.test.js" } }),
      );
    }
    const config = loadConfig({
      dataDir: join(root, "data"),
      dbPath: join(root, "data", "kampaku.db"),
      workspaceRoot: join(root, "workspace"),
      agentMode: "stub",
      plannerMode: "stub",
    });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const blockageStore = new BlockageStore(db, agentStore, pmStore);
    const skillStore = new SkillStore(db);
    questionStore.setBlockageStore(blockageStore);
    blockageStore.setQuestionStore(questionStore);

    const project = createProject(store, {
      slug: "orders-pair",
      name: "orders pair",
      status: "active",
      repositories: [
        { url: `file://${service}`, role: "service" },
        { url: `file://${client}`, role: "client" },
      ],
    });
    const lead = agentStore.getKampakuAgent();
    return { project, lead, service, client, store, pmStore, agentStore, questionStore, blockageStore, skillStore };
  }

  /** A client leaf, long enough that the splitter finds it overweight, with a repository of its own. */
  function clientLeaf(deps: ReturnType<typeof scenario>) {
    const id = uuidv4();
    const now = new Date().toISOString();
    deps.pmStore.createWorkItem({
      id,
      projectId: deps.project.id,
      title: "Client: repoint @acme/orders-service to the sibling checkout and lock it",
      // Deliberately over budget: this leaf names more files than one job may carry, which is exactly the
      // state the splitter exists for — and the state in which `s20r2` lost the repository.
      description: [
        "With the client checkout as the working directory, repoint package.json at the sibling checkout and",
        "record the resolution in package-lock.json so the import resolves without a registry. Then run the",
        "client's own declared check and quote its output. Create docs/pair-verification.md and",
        "README.md sections describing the resolution, and add test/contract-pin.test.js asserting the field",
        "order, plus test/render.test.js coverage for the new field. Confirm no file inside the service",
        "checkout was modified, installed into, or even written by this step.",
      ].join(" "),
      status: "todo",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: deps.lead.id,
      acceptanceCriteria: [
        "`npm install` completes with the client checkout as the working directory, and the completion report quotes its output plus exit code.",
        "`npm test` then exits 0 with the pre-existing render tests passing, quoted verbatim.",
        "package-lock.json exists and records @acme/orders-service as a local file link.",
        "No file in the service checkout was modified or installed into by this step.",
      ],
      frozenPaths: [],
      repository: `file://${deps.client}`,
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  it("a split inherits its parent's repository, in both the coordinator and the slices", () => {
    const deps = scenario();
    const leafId = clientLeaf(deps);
    const leaf = deps.pmStore.getWorkItem(leafId)!;
    expect(leaf.repository).toBe(`file://${deps.client}`);

    ensureLeafSplitWorkItem(deps.pmStore, deps.agentStore, deps.store, leaf);

    const created = deps.pmStore
      .listWorkItemsByProject(deps.project.id)
      .filter((item) => item.id !== leafId && item.title !== leaf.title);

    expect(created.length).toBeGreaterThan(1); // a coordinator plus at least one slice
    for (const item of created) {
      expect(item.repository, `"${item.title}" lost the repository it was split from`).toBe(
        `file://${deps.client}`,
      );
    }
    // And not one of them was placed in the project's primary, which is the service.
    expect(created.some((item) => item.repository === `file://${deps.service}`)).toBe(false);
  });

  it("a triage item is opened in the checkout of the work it unblocks", () => {
    const deps = scenario();
    const leafId = clientLeaf(deps);
    // A seat under the root, because the root reports to the emperor rather than filing a blocker.
    const lead = deps.agentStore.createSubAgent({
      slug: "orders-pair-lead",
      name: "orders pair lead",
      parentId: deps.lead.id,
      responsibilities: "Own the orders-pair work order.",
      systemPrompt: "You own the orders-pair work order.",
    });
    // `report` opens the triage item itself, which is why the gate is asserted where the product puts it.
    deps.blockageStore.report({
      projectId: deps.project.id,
      workItemId: leafId,
      reportedByAgentId: lead.id,
      description: "Two writes were refused by the work item's own rules, so nothing landed.",
    });

    const triage = deps.pmStore
      .listWorkItemsByProject(deps.project.id)
      .find((item) => item.title.startsWith("Triage blocker"));
    expect(triage, "a blocker opens a triage work item").toBeTruthy();
    expect(triage?.repository).toBe(`file://${deps.client}`);
  });
});
