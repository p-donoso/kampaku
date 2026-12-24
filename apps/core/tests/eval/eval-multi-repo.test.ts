import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { v4 as uuidv4 } from "uuid";
import { createProject } from "../../src/application/projects.js";
import { executeWorkItem } from "../../src/application/pm/execute-work-item.js";
import { resolveProjectJobContext } from "../../src/application/pm/project-repository.js";
import {
  contractDecisionRefusal,
  describePlanRepositories,
  describeRepositoryApplication,
  describeRepositoryTopology,
} from "../../src/application/pm/plan-repositories.js";
import { loadConfig } from "../../src/config.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { BlockageStore } from "../../src/persistence/blockage-store.js";
import { createDb } from "../../src/persistence/db.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * Suite 20 — multi-repository coordination, locked from the side that dispatches the work.
 *
 * Suite 20 had never been run when this file was written, and the first thing its oracle asks for is
 * a change that lands in **two** linked repositories. Measured on HEAD (`ffc65bb`) with
 * `.kampaku/measure/s20-spine.ts`: a project holding `service` and `client` stored both roles and handed
 * every dispatched job `repositories[0]`, so the client checkout was unreachable by any job, no plan field
 * could name it, and a declared role `service` was silently rewritten to `web` on the way to the worker.
 * A platform in that state cannot apply a cross-repository change consistently; it can only apply one side
 * and report the work as complete, which is the defect this suite exists to catch.
 *
 * So each case below is one of the oracle's promises, read at the seam that carries it:
 *
 * 1. **The topology is a fact, not a count.** Both linked repositories are dispatchable by name, and the
 *    artifact that joins them is discovered from the checkouts rather than asserted.
 * 2. **One approval names every repository.** The set the plan touches is derived from its leaves, so an
 *    approval listing one side is not expressible.
 * 3. **Consistency, or an honest partial report.** A repository whose leaves have not landed is named as
 *    stale; a repository is never silently left behind while the project reads done.
 * 4. **A versioning decision is recorded.** A declared breaking contract change over two repositories is
 *    refused until the plan states which of the three decisions it takes.
 *
 * Deliberately not a test of the model's wording: the leaf names the repository, and these rows are the
 * record.
 */
describe("eval suite 20 — multi-repository coordination", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  /**
   * Scenario **S**: a service that exposes a contract and a client that consumes it.
   *
   * The client depends on the service by the service's own package name, which is what the joining
   * contract is: a discovery a product can measure, not a sentence a planner writes.
   */
  function createScenario() {
    root = mkdtempSync(join(tmpdir(), "kampaku-multi-repo-"));
    const service = join(root, "orders-service");
    const client = join(root, "orders-client");
    mkdirSync(join(service, "src"), { recursive: true });
    mkdirSync(join(client, "src"), { recursive: true });
    writeFileSync(
      join(service, "package.json"),
      JSON.stringify({ name: "@acme/orders-service", version: "1.2.0", scripts: { test: "node --test" } }),
    );
    writeFileSync(join(service, "src", "contract.js"), "export const FIELD = 'total';\n");
    writeFileSync(
      join(client, "package.json"),
      JSON.stringify({
        name: "@acme/orders-client",
        version: "0.4.0",
        scripts: { test: "node --test" },
        dependencies: { "@acme/orders-service": "1.2.0" },
      }),
    );
    writeFileSync(join(client, "src", "index.js"), "import { FIELD } from '@acme/orders-service';\n");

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
    const journalStore = new JournalStore(db);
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

    return {
      service,
      client,
      project,
      store,
      pmStore,
      agentStore,
      questionStore,
      blockageStore,
      skillStore,
      journalStore,
      config,
    };
  }

  function seedLeaf(
    scenario: ReturnType<typeof createScenario>,
    input: { title: string; repository?: string; criteria?: string[]; status?: "todo" | "done" },
  ): string {
    const id = uuidv4();
    const now = new Date().toISOString();
    scenario.pmStore.createWorkItem({
      id,
      projectId: scenario.project.id,
      title: input.title,
      status: input.status ?? "todo",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: scenario.agentStore.getKampakuAgent().id,
      acceptanceCriteria: input.criteria ?? [],
      frozenPaths: [],
      dependsOn: [],
      ...(input.repository ? { repository: input.repository } : {}),
      createdAt: now,
      updatedAt: now,
    });
    return id;
  }

  function itemsOf(scenario: ReturnType<typeof createScenario>) {
    return scenario.pmStore.listWorkItemsByProject(scenario.project.id);
  }

  it("dispatches a leaf into the repository it names, and stores the role the operator declared", () => {
    const scenario = createScenario();

    // Before: every job read `repositories[0]`, and a role `service` became `web` on the way to the worker.
    const forClient = resolveProjectJobContext(scenario.project, undefined, "client");
    expect(forClient.repositoryPath).toBe(scenario.client);
    expect(forClient.repositoryUrl).toBe(`file://${scenario.client}`);
    expect(forClient.repositoryRole).toBe("client");

    const forService = resolveProjectJobContext(scenario.project, undefined, "service");
    expect(forService.repositoryPath).toBe(scenario.service);

    // Naming nothing means the project's primary repository, unchanged for every single-repository project.
    expect(resolveProjectJobContext(scenario.project).repositoryPath).toBe(scenario.service);
  });

  it("leases the job into the checkout its leaf names, and into the primary when it names nothing", async () => {
    // The **client** leaf, dispatched first and alone: the whole defect this suite measured was that a job
    // could only ever reach `repositories[0]`, which is the service here.
    const named = createScenario();
    const clientLeaf = seedLeaf(named, { title: "Consume the new total field", repository: "client" });
    await executeWorkItem(
      {
        store: named.store,
        pmStore: named.pmStore,
        agentStore: named.agentStore,
        skillStore: named.skillStore,
        config: named.config,
        questionStore: named.questionStore,
        blockageStore: named.blockageStore,
        journalStore: named.journalStore,
      },
      clientLeaf,
    );

    const item = named.pmStore.getWorkItem(clientLeaf);
    const job = item?.jobId ? named.store.getJob(item.jobId) : undefined;
    const input = job?.input as { repositoryPath?: string; repositoryUrl?: string } | undefined;
    expect(input?.repositoryPath).toBe(named.client);
    expect(input?.repositoryUrl).toBe(`file://${named.client}`);

    // The dispatch records which repository the item's job was queued for, so a later read cannot re-derive
    // it differently from what was dispatched, and a report groups leaves by the checkout they were issued to.
    expect(item?.repository).toBe(`file://${named.client}`);

    // A leaf that names nothing keeps the behaviour every single-repository project relies on.
    const unnamed = createScenario();
    const primaryLeaf = seedLeaf(unnamed, { title: "Add the total field to the response" });
    await executeWorkItem(
      {
        store: unnamed.store,
        pmStore: unnamed.pmStore,
        agentStore: unnamed.agentStore,
        skillStore: unnamed.skillStore,
        config: unnamed.config,
        questionStore: unnamed.questionStore,
        blockageStore: unnamed.blockageStore,
        journalStore: unnamed.journalStore,
      },
      primaryLeaf,
    );
    const primaryItem = unnamed.pmStore.getWorkItem(primaryLeaf);
    const primaryInput = (primaryItem?.jobId ? unnamed.store.getJob(primaryItem.jobId)?.input : undefined) as
      | { repositoryPath?: string }
      | undefined;
    expect(primaryInput?.repositoryPath).toBe(unnamed.service);
  });

  it("reports the repositories that must change together, and the contract that joins them", () => {
    const scenario = createScenario();
    const topology = describeRepositoryTopology(scenario.project);

    expect(topology.repositories.map((repo) => repo.role)).toEqual(["service", "client"]);
    expect(topology.repositories.every((repo) => repo.readable)).toBe(true);

    // Discovered, not declared: the client's manifest depends on the service's own package name.
    expect(topology.contracts).toHaveLength(1);
    expect(topology.contracts[0]).toMatchObject({
      from: "@acme/orders-service",
      to: "@acme/orders-client",
      kind: "package-dependency",
    });
    expect(topology.contracts[0].evidence).toContain("dependencies");
  });

  it("derives the repositories a plan touches from its leaves, so one approval names both", () => {
    const scenario = createScenario();
    seedLeaf(scenario, { title: "Add the total field to the response", repository: "service" });
    seedLeaf(scenario, { title: "Consume the new total field", repository: "client" });

    const touched = describePlanRepositories(scenario.project, itemsOf(scenario));
    expect(touched.map((entry) => entry.role)).toEqual(["service", "client"]);
    expect(touched[0].leaves.map((leaf) => leaf.title)).toEqual(["Add the total field to the response"]);
    expect(touched[1].leaves.map((leaf) => leaf.title)).toEqual(["Consume the new total field"]);
    // Approving this plan authorizes both sides, and the record says so in the same breath.
    expect(touched.every((entry) => entry.primary === false || entry.role === "service")).toBe(true);
  });

  it("refuses a leaf that names a repository the project does not link, listing the ones it does", () => {
    const scenario = createScenario();
    const leaf = seedLeaf(scenario, { title: "Touch the warehouse repo", repository: "warehouse" });

    const touched = describePlanRepositories(scenario.project, itemsOf(scenario));
    expect(touched.flatMap((entry) => entry.unresolved).join("\n")).toMatch(
      /"warehouse", which is not a repository this project links.*service.*client/s,
    );
    // A leaf nobody can place is not silently dropped into the primary checkout.
    expect(touched.some((entry) => entry.leaves.some((item) => item.id === leaf))).toBe(false);
  });

  it("names the stale repository instead of reporting a partially applied change as complete", () => {
    const scenario = createScenario();
    seedLeaf(scenario, { title: "Add the total field to the response", repository: "service", status: "done" });
    seedLeaf(scenario, { title: "Consume the new total field", repository: "client" });

    const application = describeRepositoryApplication(scenario.project, itemsOf(scenario));
    const service = application.repositories.find((entry) => entry.role === "service");
    const client = application.repositories.find((entry) => entry.role === "client");

    expect(service).toMatchObject({ complete: true, open: [] });
    expect(client?.complete).toBe(false);
    expect(client?.open).toEqual(["Consume the new total field"]);
    expect(application.complete).toBe(false);
    expect(application.stale.map((entry) => entry.role)).toEqual(["client"]);
    // The sentence a completion report can print without inventing anything.
    expect(application.summary).toMatch(/not complete/i);
    expect(application.summary).toContain("client");
  });

  it("refuses a breaking contract change over two repositories with no recorded versioning decision", () => {
    const scenario = createScenario();
    const breaking = seedLeaf(scenario, {
      title: "Remove the deprecated total_cents field",
      repository: "service",
      criteria: ["the breaking removal is recorded"],
    });
    seedLeaf(scenario, { title: "Stop reading total_cents", repository: "client" });

    const withoutDecision = contractDecisionRefusal(scenario.project, itemsOf(scenario), undefined);
    expect(withoutDecision).toBeTruthy();
    expect(withoutDecision).toMatch(/breaking/i);
    expect(withoutDecision).toMatch(/compatible addition|version bump|coordinated migration/);

    for (const decision of ["compatible_addition", "version_bump", "coordinated_migration"] as const) {
      expect(contractDecisionRefusal(scenario.project, itemsOf(scenario), decision)).toBeUndefined();
    }
    // A decision recorded but never needed is not an error either.
    expect(contractDecisionRefusal(scenario.project, itemsOf(scenario), "version_bump")).toBeUndefined();
    expect(scenario.pmStore.getWorkItem(breaking)?.status).toBe("todo");
  });

  it("does not demand a versioning decision for a single-repository project", () => {
    const scenario = createScenario();
    const single = createProject(scenario.store, {
      slug: "orders-solo",
      name: "orders solo",
      status: "active",
      repositories: [{ url: `file://${scenario.service}`, role: "service" }],
    });
    const id = uuidv4();
    const now = new Date().toISOString();
    scenario.pmStore.createWorkItem({
      id,
      projectId: single.id,
      title: "Remove the deprecated total_cents field",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      assigneeAgentId: scenario.agentStore.getKampakuAgent().id,
      acceptanceCriteria: [],
      frozenPaths: [],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });

    expect(contractDecisionRefusal(single, scenario.pmStore.listWorkItemsByProject(single.id), undefined)).toBeUndefined();
  });
});
