import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { describePlanRepositories, resolveRepositoryReference } from "../../src/application/pm/plan-repositories.js";
import type { ProjectRecord } from "../../src/persistence/store.js";

function project(repositories: ProjectRecord["repositories"]): ProjectRecord {
  return {
    id: "p1",
    slug: "svc-cli",
    name: "svc-cli Service + CLI",
    status: "planning",
    repositories,
    createdAt: "2026-12-16T00:00:00.000Z",
    updatedAt: "2026-12-16T00:00:00.000Z",
  };
}

const core = { url: "file:///home/pdonoso/kampaku-projects/s25r43/path", role: "core" } as const;

describe("a plan leaf naming the project slug on a single-repository project", () => {
  it("resolves to that project's one repository instead of an unresolved reference", () => {
    // Suite 25 beat 7 s25r43: the planner wrote repository "svc-cli" (the project slug) for all three
    // Node.js leaves; the project links one repository with role "core". Apply refused after approval.
    const single = project([core]);
    expect(resolveRepositoryReference(single, "svc-cli")).toEqual(core);
    const usage = describePlanRepositories(single, [{ id: "leaf-1", title: "wi-pkg-json", status: "todo", repository: "svc-cli" }]);
    expect(usage.flatMap((entry) => entry.unresolved)).toEqual([]);
    expect(usage[0]?.leaves.map((leaf) => leaf.id)).toEqual(["leaf-1"]);
  });

  it("still refuses an unknown repository name on a single-repository project", () => {
    expect(resolveRepositoryReference(project([core]), "warehouse")).toBeUndefined();
  });

  it("does not use the project slug to pick a side when two repositories are linked", () => {
    const two = project([core, { url: "file:///tmp/client", role: "client" }]);
    expect(resolveRepositoryReference(two, "svc-cli")).toBeUndefined();
  });
});

it("resolves the actual branch of a single checkout", () => {
  const root = mkdtempSync(join(tmpdir(), "kampaku-branch-"));
  try {
    mkdirSync(join(root, ".git"));
    writeFileSync(join(root, ".git", "HEAD"), "ref: refs/heads/main\n");
    const repo = { url: `file://${root}`, role: "core" };
    expect(resolveRepositoryReference(project([repo]), "main")).toEqual(repo);
    expect(resolveRepositoryReference(project([repo, core]), "main")).toBeUndefined();
  } finally { rmSync(root, { recursive: true, force: true }); }
});

it("resolves a role prefixed with apps for a single linked repository", () => {
  expect(resolveRepositoryReference(project([core]), "apps/core")).toEqual(core);
  expect(resolveRepositoryReference(project([core, { url: "file:///tmp/client", role: "client" }]), "apps/core")).toBeUndefined();
});
