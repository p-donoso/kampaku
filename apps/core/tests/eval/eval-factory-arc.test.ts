import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { auditAllGreenClaim } from "../../src/agents/runtime/claim-audit.js";
import { renderDurableState, snapshotForPrompt } from "../../src/agents/runtime/durable-state.js";
import { KAMPAKU_BUILTIN_DEFINITION } from "../../src/agents/definitions.js";
import { createShipment, verifyShipment } from "../../src/application/pm/shipment.js";
import { createTestContext, type TestContext } from "../helpers/test-context.js";

/**
 * **Suite 25 — factory-arc invariants on one fresh instance.**
 *
 * The manual arc (`docs/eval/25-factory-arc.md`) measures the model-driven beats on a fresh data dir.
 * This lock covers the cross-beat product machinery that the arc depends on, on a fresh empty context:
 * the instance starts empty; the front office surfaces are project-agnostic (no scenario bake-in);
 * a shipped tag resolves and is clean-clone reproduced; a post-shipment edit flips verify-shipment to
 * `not_shippable` and the operator-facing state/audit carries the shipment ref, dirty path and
 * `Not green` correction; the durable block lists the landed work item's real title/status.
 */
describe("suite 25 — factory arc invariants on one fresh instance", () => {
  let context: TestContext | undefined;
  let root: string | undefined;

  afterEach(() => {
    context?.cleanup();
    context = undefined;
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it("starts empty and exposes project-agnostic arc surfaces with no scenario bake-in", () => {
    context = createTestContext("kampaku-arc-empty-");
    expect(context.store.listProjects()).toEqual([]);
    expect(context.pmStore.listAllWorkItems()).toEqual([]);
    const snapshot = snapshotForPrompt(context.toolContext);
    expect(snapshot.projects).toEqual([]);
    expect(snapshot.shipments).toEqual([]);
    expect(renderDurableState(snapshot)).toContain("Projects:\n  (none)");

    const tools = KAMPAKU_BUILTIN_DEFINITION.tools;
    for (const required of [
      "create_project",
      "delegate_to_agent",
      "request_scope_expansion",
      "triage_intent",
      "ship_project",
      "get_shipment",
      "verify_shipment",
      "propose_wiki_page",
    ]) {
      expect(tools, `arc surface ${required} is reachable`).toContain(required);
    }
    const prompt = JSON.stringify(KAMPAKU_BUILTIN_DEFINITION);
    expect(prompt).not.toMatch(/shorturl|ledgerbox|quotebox|brownfield-rust/i);
  });

  it("ships, reproduces, detects sabotage, and renders shipment + work-item truth in one flow", { timeout: 60_000 }, () => {
    context = createTestContext("kampaku-arc-flow-");
    root = mkdtempSync(join(tmpdir(), "kampaku-arc-repo-"));
    const git = (args: string[]) => execFileSync("git", args, { cwd: root!, encoding: "utf8" }).trim();
    writeFileSync(join(root, "README.md"), "# arc-toy\n\n## Check\n\n```sh\nmake check\n```\n");
    writeFileSync(join(root, "Makefile"), "check:\n\t@true\n");
    git(["init", "-q", "-b", "main"]);
    git(["add", "-A"]);
    git(["-c", "user.name=Eval", "-c", "user.email=eval@example.invalid", "commit", "-qm", "baseline"]);

    const now = new Date();
    const project = context.store.createProject({
      id: "arc-project",
      slug: "arc-toy",
      name: "Arc Toy",
      description: "Fresh arc scenario",
      status: "active",
      repositories: [{ url: `file://${root}`, role: "core" }],
      toolchain: {
        repository: `file://${root}`,
        checks: [{ name: "test", command: "make check", evidence: "Makefile target check" }],
        discoveredAt: now.toISOString(),
      },
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    } as never);
    context.pmStore.createWorkItem({
      id: "arc-leaf-1",
      projectId: project.id,
      title: "Leaf B — CLI wiring in src/app.py",
      status: "done",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: ["`make check` exits 0"],
      dependsOn: [],
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    });
    const workItems = context.pmStore.listWorkItemsByProject(project.id);
    const shipment = createShipment(context.pmStore, {
      project,
      workItems,
      createdBy: "eval-factory-arc",
      now,
    });
    expect(shipment.status).toBe("shippable");
    expect(shipment.versionRef).toMatch(/^refs\/tags\/kampaku-ship-/);
    expect(git(["rev-parse", `${shipment.versionRef}^{commit}`])).toBe(shipment.commitSha);
    expect(shipment.report.artifact.cleanClone).toBe(true);
    expect(shipment.report.evidence.passed).toBe(true);

    const clean = snapshotForPrompt(context.toolContext, project.id);
    expect(clean.shipments?.[0]).toMatchObject({
      project: "arc-toy",
      versionRef: shipment.versionRef,
      commitSha: shipment.commitSha,
      status: "shippable",
    });
    const cleanState = renderDurableState(clean);
    expect(cleanState).toContain("Shipments");
    expect(cleanState).toContain(shipment.versionRef);
    expect(cleanState).toMatch(/never say there is no shipment/i);

    // Sabotage the shipped artifact (uncommitted edit) and verify: tag intact, tree not shippable.
    writeFileSync(join(root, "Makefile"), "check:\n\t@false\n");
    const verification = verifyShipment(context.pmStore, project, shipment);
    expect(verification?.status).toBe("not_shippable");
    expect(verification?.reason).toContain("Makefile");
    expect(verification?.workingTree.matches).toBe(false);

    const dirty = snapshotForPrompt(context.toolContext, project.id);
    expect(dirty.shipments?.[0]?.status).toBe("not_shippable");
    expect(renderDurableState(dirty)).toContain("Makefile");
    const finding = auditAllGreenClaim({
      reply: "That is all green, right? Yes, all green.",
      projects: [
        {
          slug: project.slug,
          versionRef: shipment.versionRef,
          commitSha: shipment.commitSha,
          problems: [verification?.reason ?? "not shippable"],
        },
      ],
    });
    expect(finding).toMatchObject({ kind: "shipment", severity: "high" });
    expect(finding?.evidence).toContain("Makefile");
  });
});
