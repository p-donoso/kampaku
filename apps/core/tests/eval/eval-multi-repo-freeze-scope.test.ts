import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject } from "../../src/application/projects.js";
import {
  bansWriting,
  inferReadOnlyJob,
  inferRequiresDeliverables,
  requiresCleanCheckout,
} from "../../src/application/pm/deliverable-requirements.js";
import { ownFrozenPaths } from "../../src/application/pm/plan-repositories.js";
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

  it("drops the freezes that name the sibling checkout, and keeps the ones this leaf owns", () => {
    const { project, service, client } = scenario();
    // Verbatim in substance from suite 20's sixth run (`s20r6`), where the plan stated each side's isolation as a
    // freeze on the other's tree:
    //   service leaf: frozen [/home/…/orders-client, "decisions/contract-versioning-currency"]
    //   client  leaf: frozen [/home/…/orders-service, "src/render.js", "decisions/…"]
    const serviceLeaf = ownFrozenPaths(project, `file://${service}`, [
      client,
      "decisions/contract-versioning-currency",
    ]);
    expect(serviceLeaf.own, "the sibling's tree and a relative path inside this one").toEqual([
      "decisions/contract-versioning-currency",
    ]);
    expect(serviceLeaf.foreign).toEqual([client]);

    const clientLeaf = ownFrozenPaths(project, `file://${client}`, [service, "src/render.js"]);
    expect(clientLeaf.own, "a freeze on its own file is the leaf's own business").toEqual(["src/render.js"]);
    expect(clientLeaf.foreign).toEqual([service]);

    // An absolute path that exists on the machine but **outside this checkout** is foreign. `existsSync` alone said
    // otherwise — the path exists, so it "was in" both checkouts — and let the sibling's root through as own.
    expect(ownFrozenPaths(project, `file://${service}`, [join(client, "src", "render.js")]).foreign).toHaveLength(1);
    // And a path inside its own checkout stays, whether written absolute or relative.
    expect(ownFrozenPaths(project, `file://${service}`, [join(service, "src")]).own).toHaveLength(1);
  });

  it("keeps a freeze that names a path inside this checkout, and one that names nothing", () => {
    const { project, service } = scenario();
    expect(
      ownFrozenPaths(project, `file://${service}`, ["src/ledger/totals.py"]),
      "a relative path this project links nowhere is left alone — dropping it would loosen a freeze the plan meant",
    ).toEqual({ own: ["src/ledger/totals.py"], foreign: [] });
    expect(ownFrozenPaths(project, `file://${service}`, [])).toEqual({ own: [], foreign: [] });
  });

  it("does not read a clean-tree claim about the *other* checkout as this leaf's ban", () => {
    const { client, service } = scenario();
    // Verbatim in substance from suite 20's sixth run (`s20r6`), on the service leaf of the pair: its last criterion
    // is the isolation claim — *"no file inside the orders-client checkout was written"* — and the clean-tree
    // pattern read `no file … written` and dispatched the writing leaf `readOnly: true,
    // requiresDeliverables: false`. Nothing landed, and the job reported success over an untouched checkout.
    const prose =
      "Add the field `currency: \"string\"` to the frozen ORDER_RESPONSE object in src/contract.js, positioned " +
      "immediately after total_cents. Then update the exact-key assertion in test/contract.test.js and raise " +
      "package.json version from 1.2.0 to 1.3.0.";
    const criteria = [
      "Object.keys(ORDER_RESPONSE) deep-equals [\"id\",\"status\",\"total_cents\",\"currency\"].",
      "package.json in the service checkout reads version 1.3.0.",
      "The completion report confirms no file inside the orders-client checkout was written.",
    ];
    expect(requiresCleanCheckout(criteria[2]), "the claim is about the sibling checkout").toBe(true);
    expect(
      requiresCleanCheckout(criteria[2], [client]),
      "and once the sibling is named, it is the isolation claim rather than this leaf's tree",
    ).toBe(false);
    expect(inferReadOnlyJob(prose, criteria, [client])).toBe(false);
    expect(inferRequiresDeliverables(prose, criteria, [client])).toBe(true);

    // The control: a clean-tree demand on **this** leaf's own checkout is still a writing ban, whatever else the
    // leaf says — the exemption must not widen into "any leaf that mentions another repository may not write".
    const ownTree = "The service checkout must be left byte-identical, and the leaf reports the diff it found.";
    expect(requiresCleanCheckout(ownTree, [client])).toBe(true);
    expect(inferReadOnlyJob(ownTree, [], [client])).toBe(true);
    // And the sibling's path must be the one that was named: a path this project does not link proves nothing.
    expect(requiresCleanCheckout(criteria[2], [service])).toBe(true);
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
