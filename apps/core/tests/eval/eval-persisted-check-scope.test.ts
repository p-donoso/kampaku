import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildProjectContext, currentProjectContext } from "../../src/application/project-context.js";
import { persistedProjectChecks } from "../../src/application/pm/project-checks.js";
import { inferRequiredCheckScripts } from "../../src/application/pm/work-item-checks.js";
import { traceabilityOf } from "../../src/delegator/check-validation.js";
import type { ProjectRecord } from "../../src/persistence/store.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("persisted package checks", () => {
  it("derives distinct checks from a snapshot and refuses an undeclared package", () => {
    const root = mkdtempSync(join(tmpdir(), "kampaku-check-snapshot-"));
    dirs.push(root);
    for (const name of ["api", "client"]) {
      mkdirSync(join(root, "packages", name), { recursive: true });
      writeFileSync(join(root, "packages", name, "Makefile"), "test:\n\t@echo ok\n");
      writeFileSync(join(root, "packages", name, "go.mod"), "module example.test/" + name);
    }
    const now = new Date().toISOString();
    const project: ProjectRecord = { id: "p", slug: "p", name: "P", status: "active",
      repositories: [{ url: pathToFileURL(root).href }], createdAt: now, updatedAt: now };
    project.projectContext = buildProjectContext(project);
    const checks = persistedProjectChecks(project);
    expect(checks.map(check => check.name)).toEqual(expect.arrayContaining(["packages/api::test", "packages/client::test"]));
    expect(inferRequiredCheckScripts("The packages/api::test check passes")).toEqual(["packages/api::test"]);
    expect(traceabilityOf("The packages/api::test check passes", "packages/api::test", root, checks)).toBeDefined();
    expect(traceabilityOf("The packages/missing::test check passes", "packages/missing::test", root, checks)).toBeUndefined();
    writeFileSync(join(root, "packages/api/Makefile"), "lint:\n\t@echo changed\n");
    expect(currentProjectContext(project).repositories[0].checks.state).toBe("stale");
  });
});
