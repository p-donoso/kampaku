import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import { bansWriting, inferReadOnlyJob } from "../../src/application/pm/deliverable-requirements.js";
import { foreignFreezeFinding } from "../../src/application/pm/plan-repositories.js";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/persistence/db.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **Two ways a cross-repository plan made its own leaf impossible, both measured on suite 20's `s20r3`.**
 *
 * **One: the freeze belonged to the other checkout.** The plan's two leaves came out with their `frozen_paths`
 * exchanged —
 *
 * ```text
 * "Add currency to ORDER_RESPONSE contract in orders-service"      frozen: package.json, package-lock.json, src/render.js,      test/render.test.js
 * "Assert client renders currency from the shared contract in orders-client"  frozen: package.json, package-lock.json, src/contract.js, test/contract.test.js
 * ```
 *
 * — because a plan that documents both sides writes each side's scoping sentence somewhere, and the planner put
 * the service's file list on the client's leaf and the client's on the service's. Every path it froze was real,
 * and every one of them was the file the leaf existed to edit. The service leaf's job `5f5467a9` therefore ran
 * with both of its target files frozen and answered, correctly, that the edit could not be made.
 *
 * **Two: a scope bound read as a writing ban.** The same leaf's prose says *"do not edit any file outside the two
 * target paths"* — the sentence that **licenses** the two edits — and `bansWriting` read *"do not edit any file"*
 * and dispatched the job `readOnly: true, requiresDeliverables: false`. So the leaf whose whole purpose was to
 * add a field was forbidden to write, and the platform had rendered a plan it had just approved unsatisfiable.
 *
 * Each case below is one of those two, asked at the seam where the decision is made.
 */
describe("a cross-repository plan cannot freeze, or silence, its own leaf", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function scenario() {
    root = mkdtempSync(join(tmpdir(), "kampaku-freeze-scope-"));
    const service = join(root, "orders-service");
    const client = join(root, "orders-client");
    for (const dir of [service, client]) {
      mkdirSync(join(dir, "src"), { recursive: true });
      mkdirSync(join(dir, "test"), { recursive: true });
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: dir }));
    }
    writeFileSync(join(service, "src", "contract.js"), "export const ORDER_RESPONSE = {};\n");
    writeFileSync(join(client, "src", "render.js"), "export function render() {}\n");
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
      status: "planning",
      repositories: [
        { url: `file://${service}`, role: "service" },
        { url: `file://${client}`, role: "client" },
      ],
    });
    return { project, service, client };
  }

  it("refuses the leaf whose freeze names only the sibling checkout's files", () => {
    const { project, service } = scenario();
    const finding = foreignFreezeFinding(project, {
      title: "Add currency to ORDER_RESPONSE contract in orders-service",
      repository: `file://${service}`,
      frozenPaths: ["package.json", "package-lock.json", "src/render.js", "test/render.test.js"],
    });
    expect(finding, "every frozen path lives in the client, and this is the service leaf").toBeTruthy();
    expect(finding).toContain("orders-service");
    expect(finding).toContain("client");
  });

  it("accepts a freeze this checkout owns, and one that names nothing", () => {
    const { project, service } = scenario();
    expect(
      foreignFreezeFinding(project, {
        title: "Add currency to ORDER_RESPONSE contract in orders-service",
        repository: `file://${service}`,
        frozenPaths: ["src/ledger/totals.py"],
      }),
      "the leaf names its own target files in its criteria; the freeze names a file that is not in either checkout",
    ).toBeUndefined();
    expect(
      foreignFreezeFinding(project, {
        title: "Add currency to ORDER_RESPONSE contract in orders-service",
        repository: `file://${service}`,
        frozenPaths: [],
      }),
    ).toBeUndefined();
  });

  it("reads a scope bound as a licence, and a ban as a ban", () => {
    const prose =
      "Add one field to the shared contract: `currency`, appended to ORDER_RESPONSE in src/contract.js. Then " +
      "update test/contract.test.js so its key-order assertion includes the new field. Do not bump the package " +
      "version, do not touch dependencies, do not edit any file outside the two target paths, and do not " +
      "initialize version control.";
    expect(bansWriting(prose), "'outside the two target paths' licenses those two edits").toBe(false);
    expect(inferReadOnlyJob(prose, [])).toBe(false);

    const banned = "Record the contract as it stands. Do not edit any file in the checkout.";
    expect(bansWriting(banned), "no bound, so nothing is licensed").toBe(true);
    expect(inferReadOnlyJob(banned, [])).toBe(true);

    const boundedAndBanned =
      "Leave the report in your answer only. Do not create any file in the checkout; do not edit any file " +
      "outside src/report.md.";
    expect(bansWriting(boundedAndBanned), "a bound does not lift an unbounded ban beside it").toBe(true);
  });
});
