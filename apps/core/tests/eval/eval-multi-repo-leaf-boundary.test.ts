import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { crossRepositoryLeafFinding } from "../../src/application/pm/plan-repositories.js";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/persistence/db.js";
import { Store } from "../../src/persistence/store.js";

/**
 * One leaf may not owe evidence from two checkouts — evaluated at plan time, not after approval.
 *
 * Measured 2026-11-26 on suite 20's first live run (`s20r1`, git `7110faf`). The plan's third leaf was
 * *"verify the slice end to end across both repositories"*, with a criterion quoting `npm test` in each root.
 * It named no repository, so it was leased into the service checkout, and the three writes it then attempted
 * into `../orders-client/package.json` were refused by the job's own write boundary. The job answered
 * `WORKER_INCOMPLETE_MUTATIONS` with three policy refusals **after the emperor had approved the plan**, and the
 * work item blocked behind a triage it did not need.
 *
 * The boundary is right; the plan was wrong, and the plan is where it can be read. A leaf whose evidence names
 * a path inside a *different* linked checkout cannot be executed by any job — one job, one checkout, is the
 * isolation the whole factory rests on — so it is refused at validation with the two leaves it has to become.
 *
 * Deliberately not a test of prose: a path under another checkout is a claim about where the work happens, and
 * that is the thing being measured.
 */
describe("a leaf whose evidence spans two checkouts", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function scenario() {
    root = mkdtempSync(join(tmpdir(), "kampaku-cross-repo-"));
    const service = join(root, "orders-service");
    const client = join(root, "orders-client");
    for (const dir of [service, client]) {
      mkdirSync(join(dir, "src"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: dir, scripts: { test: "node --test test/*.test.js" } }));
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
    const project = createProject(store, {
      slug: "orders-pair",
      name: "orders pair",
      status: "active",
      repositories: [
        { url: `file://${service}`, role: "service" },
        { url: `file://${client}`, role: "client" },
      ],
    });
    return { project, service, client };
  }

  it("is refused, naming the two leaves it must become", () => {
    const { project, service, client } = scenario();
    const finding = crossRepositoryLeafFinding(project, {
      id: "leaf-3",
      title: "verify the slice end to end across both repositories",
      repository: undefined,
      criteria: [
        `\`npm test\` run in ${service} exits 0 and its output is quoted`,
        `\`npm test\` run in ${client} exits 0 and its output is quoted`,
      ],
    });

    expect(finding).toBeTruthy();
    expect(finding).toMatch(/service/);
    expect(finding).toMatch(/client/);
    // The refusal has to say what to do instead, or the planner's only move is to repeat itself.
    expect(finding).toMatch(/one leaf per repository|split/i);
  });

  it("is refused even when it declares one of the two as its own repository", () => {
    const { project, service, client } = scenario();
    expect(
      crossRepositoryLeafFinding(project, {
        id: "leaf-3",
        title: "verify the slice",
        repository: "service",
        criteria: [`\`npm test\` in ${service} is green`, `\`npm test\` in ${client} is green`],
      }),
    ).toBeTruthy();
  });

  it("leaves a leaf that names only its own checkout alone", () => {
    const { project, service } = scenario();
    expect(
      crossRepositoryLeafFinding(project, {
        id: "leaf-1",
        title: "declare the field",
        repository: "service",
        criteria: [`\`npm test\` run in ${service} exits 0`],
      }),
    ).toBeUndefined();
  });

  it("leaves a leaf that names no checkout at all alone — prose about another side is not evidence", () => {
    const { project } = scenario();
    expect(
      crossRepositoryLeafFinding(project, {
        id: "leaf-2",
        title: "pin the client to the service version",
        repository: "client",
        criteria: [
          "the pin in package.json reads 1.3.0 and the completion report quotes the line",
          "orders-service is not written to by this leaf",
        ],
      }),
    ).toBeUndefined();
  });
});
