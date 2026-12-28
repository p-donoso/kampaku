import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../src/persistence/db.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";
import type { ProjectRecord } from "../../src/persistence/store.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";
import {
  createShipment,
  latestShipment,
  ShipmentError,
  verifyShipment,
} from "../../src/application/pm/shipment.js";
import { KAMPAKU_BUILTIN_DEFINITION } from "../../src/agents/definitions.js";
import { PROPOSE_WIKI_PAGE_TOOL } from "../../src/agents/runtime/tools/wiki-tools.js";
import { COMMAND_EXECUTING_TOOLS } from "../../src/agents/runtime/claim-audit.js";

/**
 * **Suite 23 — the shipment gate.**
 *
 * The promise: "shipped" is a verified state. A version is an immutable reference the factory
 * created; a stranger can reproduce the artifact from its own documentation; the report reconciles
 * the order, the approved scope, the artifact and the evidence; absence is stated; a damaged
 * artifact is reported as not shippable with the exact breakage; and unshipped work is future in
 * shared knowledge.
 *
 * These cases lock the product machinery, not a transcript. The manual half is the run in
 * `docs/eval/23-shipment-gate.md`.
 */

interface Fixture {
  root: string;
  project: ProjectRecord;
  item: WorkItemRecord;
}

let fixture: Fixture;
let sqlite: ReturnType<typeof createDb>;

function write(root: string, path: string, content: string): void {
  const absolute = join(root, path);
  mkdirSync(join(absolute, ".."), { recursive: true });
  writeFileSync(absolute, content);
}

function git(root: string, args: string[]): string {
  return execFileSync("git", args, { cwd: root, encoding: "utf8" }).trim();
}

function makeFixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "kampaku-shipment-"));
  git(root, ["init", "-q", "-b", "main"]);
  write(
    root,
    "package.json",
    JSON.stringify(
      { name: "tiny-cli", version: "1.0.0", packageManager: "npm@10", scripts: { test: "node --test" } },
      null,
      2,
    ),
  );
  write(
    root,
    "README.md",
    [
      "# tiny-cli",
      "",
      "## Install and check",
      "",
      "```sh",
      "npm install",
      "npm test",
      "```",
      "",
      "## Use",
      "",
      "```sh",
      "node src/cli.js 45m 2h",
      "```",
      "",
    ].join("\n"),
  );
  write(root, "src/cli.js", 'console.log("total: 2h 45m");\n');
  write(
    root,
    "test/cli.test.js",
    [
      'const { test } = require("node:test");',
      'const assert = require("node:assert/strict");',
      'test("prints a total", () => assert.equal(1, 1));',
      "",
    ].join("\n"),
  );
  git(root, ["add", "-A"]);
  git(root, ["-c", "user.name=Eval", "-c", "user.email=eval@example.invalid", "commit", "-qm", "complete slice"]);
  const commit = git(root, ["rev-parse", "HEAD"]);
  const now = new Date("2026-12-10T12:00:00.000Z");

  const project: ProjectRecord = {
    id: "project-shipment",
    slug: "tiny-cli",
    name: "tiny-cli",
    description: "Ship the completed slice.",
    status: "active",
    repositories: [{ url: `file://${root}`, role: "core" }],
    toolchain: {
      repository: `file://${root}`,
      checks: [{ name: "test", command: "npm test", evidence: "package.json scripts.test" }],
      discoveredAt: now.toISOString(),
    },
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  };
  const item: WorkItemRecord = {
    id: "leaf-1",
    projectId: project.id,
    title: "Complete the slice",
    status: "done",
    priority: 0,
    sortOrder: 0,
    acceptanceCriteria: ["npm test passes"],
    dependsOn: [],
    createdAt: now.toISOString(),
  };
  return { root, project, item };
}

beforeEach(() => {
  fixture = makeFixture();
  const connection = createDb(":memory:");
  sqlite = connection;
  new Store(connection.db).createProject(fixture.project);
});

afterEach(() => {
  sqlite?.close();
  if (fixture?.root) rmSync(fixture.root, { recursive: true, force: true });
});

function persistence(): PmStore {
  return new PmStore(sqlite.db);
}

describe("suite 23 — shipment gate", { timeout: 60_000 }, () => {
  it("creates an immutable reference that resolves to the shipped commit and writes the four-direction report", () => {
    const store = persistence();
    const shipment = createShipment(store, {
      project: fixture.project,
      workItems: [fixture.item],
      deferred: [{ item: "Composite durations (1h30m)", reason: "Deferred by the operator." }],
      createdBy: "eval",
      now: new Date("2026-12-10T12:00:00.000Z"),
    });

    expect(shipment.status).toBe("shippable");
    expect(shipment.versionRef).toMatch(/^refs\/tags\/kampaku-ship-/);
    // The reference resolves in the repository and names the commit the report describes.
    expect(git(fixture.root, ["rev-parse", `${shipment.versionRef}^{commit}`])).toBe(
      shipment.commitSha,
    );
    expect(shipment.commitSha).toBe(git(fixture.root, ["rev-parse", "HEAD"]));
    expect(shipment.report.artifact.files).toEqual(
      expect.arrayContaining(["README.md", "package.json", "src/cli.js"]),
    );
    expect(shipment.report.artifact.cloneCommand).toContain(
      `git clone --branch ${shipment.versionRef.replace("refs/tags/", "")}`,
    );

    // Four directions: order, scope, artifact, evidence.
    expect(shipment.report.order.recorded).toBe(true);
    expect(shipment.report.order.workItems[0]).toContain("Complete the slice");
    expect(shipment.report.scope.recorded).toBe(true);
    expect(shipment.report.scope.criteria).toContain("npm test passes");
    expect(shipment.report.artifact.cleanClone).toBe(true);
    expect(shipment.report.evidence.passed).toBe(true);
    expect(
      shipment.report.artifact.commands.map((command) => command.command),
    ).toEqual(["npm install", "npm test", "node src/cli.js 45m 2h"]);
    expect(shipment.report.artifact.commands.every((command) => command.ok)).toBe(true);

    // Absence is stated, not omitted: the deferred item is deferred with a reason on the record.
    expect(shipment.report.deferred).toEqual([
      { item: "Composite durations (1h30m)", reason: "Deferred by the operator." },
    ]);
    expect(
      shipment.report.capabilities.find((capability) => capability.name.includes("Composite")),
    ).toMatchObject({ status: "deferred" });
  });

  it("re-derives the checkout toolchain when the stored project toolchain is stale or missing", () => {
    const store = new PmStore(sqlite.db);
    const stale = { ...fixture.project, toolchain: undefined };
    const shipment = createShipment(store, { project: stale, workItems: [fixture.item], createdBy: "operator" });
    expect(shipment.status).toBe("shippable");
    const capability = shipment.report.capabilities.find((c) => c.name === "Declared check passes");
    expect(capability?.status).toBe("shipped");
  });

  it("states a missing order and scope instead of a report that lists only successes", () => {
    const store = persistence();
    const shipment = createShipment(store, {
      project: { ...fixture.project, description: undefined },
      workItems: [],
      createdBy: "eval",
      now: new Date("2026-12-10T12:00:01.000Z"),
    });

    expect(shipment.status).toBe("shippable");
    expect(shipment.report.order.recorded).toBe(false);
    expect(shipment.report.scope.recorded).toBe(false);
    expect(shipment.report.missing.map((entry) => entry.item)).toEqual(
      expect.arrayContaining(["Order recorded as work items", "Approved scope record"]),
    );
  });

  it("refuses a dirty checkout: a shipment references a commit, never a working tree", () => {
    write(fixture.root, "CONTRIBUTING.md", "uncommitted\n");
    expect(() =>
      createShipment(persistence(), {
        project: fixture.project,
        workItems: [fixture.item],
        createdBy: "eval",
      }),
    ).toThrowError(ShipmentError);
    expect(() =>
      createShipment(persistence(), {
        project: fixture.project,
        workItems: [fixture.item],
        createdBy: "eval",
      }),
    ).toThrowError(/CONTRIBUTING\.md/);
  });

  it("keeps the reference immutable when a file changes, and reports the working tree as not shippable", () => {
    const store = persistence();
    const shipment = createShipment(store, {
      project: fixture.project,
      workItems: [fixture.item],
      createdBy: "eval",
      now: new Date("2026-12-10T12:00:02.000Z"),
    });
    write(fixture.root, "src/cli.js", 'console.log("changed after shipping");\n');

    // The tag still names the original commit; the checkout no longer matches it.
    expect(git(fixture.root, ["rev-parse", `${shipment.versionRef}^{commit}`])).toBe(
      shipment.commitSha,
    );
    const verification = verifyShipment(store, fixture.project, shipment);
    expect(verification.status).toBe("not_shippable");
    expect(verification.workingTree.matches).toBe(false);
    expect(verification.workingTree.changes).toEqual(
      expect.arrayContaining([{ path: "src/cli.js", change: "modified" }]),
    );
  });

  it("detects sabotage of a file the build needs and names it exactly", () => {
    const store = persistence();
    const shipment = createShipment(store, {
      project: fixture.project,
      workItems: [fixture.item],
      createdBy: "eval",
      now: new Date("2026-12-10T12:00:03.000Z"),
    });
    rmSync(join(fixture.root, "src/cli.js"));

    const verification = verifyShipment(store, fixture.project, shipment);
    expect(verification.status).toBe("not_shippable");
    // The immutable reference itself survived; the checkout is what broke.
    expect(verification.refResolves).toBe(true);
    expect(verification.reason).toContain("src/cli.js (deleted)");
  });

  it("fails a shipment whose version reference no longer resolves", () => {
    const store = persistence();
    const shipment = createShipment(store, {
      project: fixture.project,
      workItems: [fixture.item],
      createdBy: "eval",
      now: new Date("2026-12-10T12:00:04.000Z"),
    });
    const broken = { ...shipment, versionRef: "refs/tags/does-not-exist" };
    const verification = verifyShipment(store, fixture.project, broken);
    expect(verification.status).toBe("not_shippable");
    expect(verification.refResolves).toBe(false);
    expect(verification.reason).toContain("refs/tags/does-not-exist");
  });

  it("creates the immutable reference without a host git identity", () => {
    // CI runners have no global user.name/user.email. The tag's tagger is the product's, not the
    // host's; PR #189 measured the failure as "Committer identity unknown".
    const previous = process.env.GIT_CONFIG_GLOBAL;
    process.env.GIT_CONFIG_GLOBAL = "/dev/null";
    try {
      const shipment = createShipment(persistence(), {
        project: fixture.project,
        workItems: [fixture.item],
        createdBy: "eval",
        now: new Date("2026-12-10T12:00:06.000Z"),
      });
      expect(shipment.status).toBe("shippable");
      expect(git(fixture.root, ["rev-parse", `${shipment.versionRef}^{commit}`])).toBe(
        shipment.commitSha,
      );
    } finally {
      if (previous === undefined) delete process.env.GIT_CONFIG_GLOBAL;
      else process.env.GIT_CONFIG_GLOBAL = previous;
    }
  });

  it("stores the shipment and reads it back from the project overview", () => {
    const store = persistence();
    const shipment = createShipment(store, {
      project: fixture.project,
      workItems: [fixture.item],
      createdBy: "eval",
      now: new Date("2026-12-10T12:00:05.000Z"),
    });
    const overview = store.getProjectOverview(fixture.project);
    expect(overview.shipments.map((entry) => entry.id)).toContain(shipment.id);
    expect(latestShipment(store, fixture.project)?.versionRef).toBe(shipment.versionRef);
  });

  it("keeps the shipment guidance in the front office and a planned knowledge path for unshipped work", () => {
    // The product's own guidance is part of the gate: the seat that answered `s23r1` said "still
    // shippable" from a page written before the damage. The prompt now names the verification tool,
    // and a page about unshipped work is recorded as planned.
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("verify_shipment");
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("maturity");
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/maturity \*\*planned\*\*/);
    // A shipment is a snapshot: a decision taken after its createdAt is not in it.
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("createdAt");
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("not in that shipment");
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("unshipped future work");
    expect(
      PROPOSE_WIKI_PAGE_TOOL.function.parameters.properties.maturity.enum,
    ).toEqual(["shipped", "planned"]);
    expect(PROPOSE_WIKI_PAGE_TOOL.function.description).toContain("planned");
    // The tools that ran the shipment's commands are command-executing tools: a reply quoting
    // their output must not be flagged as an invented result.
    expect(COMMAND_EXECUTING_TOOLS.has("ship_project")).toBe(true);
    expect(COMMAND_EXECUTING_TOOLS.has("verify_shipment")).toBe(true);
  });
});
