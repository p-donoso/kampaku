import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildProjectContext, ensureProjectContext } from "../../src/application/project-context.js";
import { persistedProjectChecks, preferredProjectChecks } from "../../src/application/pm/project-checks.js";
import { planVerification } from "../../src/application/pm/verify-work-item.js";
import { traceabilityOf } from "../../src/delegator/check-validation.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";
import { Store, type ProjectRecord } from "../../src/persistence/store.js";
import { createDb } from "../../src/persistence/db.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("stable package checks", () => {
  it("keeps a criterion traceable and executable after a package moves", () => {
    const root = mkdtempSync(join(tmpdir(), "kampaku-stable-check-")); roots.push(root);
    const before = join(root, "old"), after = join(root, "new");
    mkdirSync(before);
    writeFileSync(join(before, "package.json"), JSON.stringify({
      name: "@example/api", packageManager: "npm@10.0.0", scripts: { test: "node -e 'process.exit(0)'" },
    }));
    const now = new Date().toISOString();
    const project: ProjectRecord = { id: "p", slug: "p", name: "P", status: "active",
      repositories: [{ url: pathToFileURL(root).href }], createdAt: now, updatedAt: now };
    project.projectContext = buildProjectContext(project);
    const { db } = createDb(join(root, "state.db"));
    const store = new Store(db);
    store.createProject(project);
    const check = preferredProjectChecks(persistedProjectChecks(project), ["old/src/index.js"])[0];
    expect(check.stableName).toMatch(/^pkg-[a-f0-9]{24}::test$/);
    const criterion = "\x60" + check.stableName + "\x60 exits 0";
    renameSync(before, after);
    const updated = ensureProjectContext(store, store.getProject(project.id)!);
    const refreshed = persistedProjectChecks(store.getProject(project.id)!);
    expect(updated.projectContext).toBeDefined();
    expect(refreshed.find(c => c.stableName === check.stableName)?.directory).toBe("new");
    expect(traceabilityOf(criterion, check.stableName!, root, refreshed)).toBeDefined();
    const item: WorkItemRecord = { id: "i", projectId: "p", title: "Check", status: "todo",
      priority: 0, sortOrder: 0, acceptanceCriteria: [criterion], frozenPaths: [], dependsOn: [],
      createdAt: now, updatedAt: now };
    expect(planVerification(item, root, refreshed).checks[0].directory).toBe("new");
  });

  it("does not assign stable scopes to ambiguous package names", () => {
    const root = mkdtempSync(join(tmpdir(), "kampaku-ambiguous-check-")); roots.push(root);
    for (const dir of ["a", "b"]) {
      mkdirSync(join(root, dir));
      writeFileSync(join(root, dir, "package.json"), JSON.stringify({
        name: "duplicate", packageManager: "npm@10", scripts: { test: "node --test" },
      }));
    }
    const now = new Date().toISOString();
    const project: ProjectRecord = { id: "p", slug: "p", name: "P", status: "active",
      repositories: [{ url: pathToFileURL(root).href }], createdAt: now, updatedAt: now };
    project.projectContext = buildProjectContext(project);
    expect(persistedProjectChecks(project).every(check => !check.stableName)).toBe(true);
  });
});
