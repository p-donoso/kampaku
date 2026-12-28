import { mkdtempSync, mkdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { buildProjectContext } from "../../src/application/project-context.js";
import { verifyWorkItem } from "../../src/application/pm/verify-work-item.js";
import { ensureDefaultWikiPages } from "../../src/application/wiki/default-pages.js";
import { assessProjectPlanChecks } from "../../src/delegator/check-validation.js";
import { createDb } from "../../src/persistence/db.js";
import { PmStore, type WorkItemRecord } from "../../src/persistence/pm-store.js";
import { WikiStore } from "../../src/persistence/wiki-store.js";
import { type ProjectRecord } from "../../src/persistence/store.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "kampaku-repository-selection-"));
  roots.push(root);
  const first = join(root, "first"), second = join(root, "second");
  mkdirSync(first); mkdirSync(second);
  writeFileSync(join(first, "Makefile"), "check:\n\t@exit 1\n");
  writeFileSync(join(second, "Makefile"), "check:\n\t@exit 0\n");
  const now = new Date().toISOString();
  const project: ProjectRecord = { id: "p", slug: "p", name: "P", status: "active",
    repositories: [{ url: pathToFileURL(first).href, role: "first" },
      { url: pathToFileURL(second).href, role: "second" }], createdAt: now, updatedAt: now };
  project.projectContext = buildProjectContext(project);
  const { db } = createDb(join(root, "test.db"));
  return { root, first, second, project, pm: new PmStore(db), wiki: new WikiStore(db) };
}

describe("repository-specific checks", () => {
  it("validates each planned leaf against its declared repository", () => {
    const { project, second } = fixture();
    writeFileSync(join(second, "Makefile"), "lint:\n\t@exit 0\n");
    project.projectContext = buildProjectContext(project);
    const items = [
      { title: "First", priority: 0, repository: "first", acceptance_criteria: ["\`make lint\` exits 0"] },
      { title: "Second", priority: 0, repository: "second", acceptance_criteria: ["\`make lint\` exits 0"] },
    ];
    expect(assessProjectPlanChecks(items, project).findings.map(finding => finding.title)).toEqual(["First"]);
  });

  it("reports a missing check even when another repository has one", () => {
    const { project, first } = fixture();
    unlinkSync(join(first, "Makefile"));
    project.projectContext = buildProjectContext(project);
    const assessment = assessProjectPlanChecks([
      { title: "First", priority: 0, repository: "first" },
      { title: "Second", priority: 0, repository: "second" },
    ], project);
    expect(assessment.declaresNothing).toBe(true);
    expect(assessment.repositoriesWithoutChecks).toEqual([project.repositories[0].url]);
  });

  it("verifies the work item's repository and refuses an unknown repository", () => {
    const { project, pm, second } = fixture();
    const now = new Date().toISOString();
    const item: WorkItemRecord = { id: "item", projectId: project.id, title: "Check second",
      status: "done", priority: 0, sortOrder: 0, repository: "second",
      acceptanceCriteria: ["\`make check\` exits 0"], frozenPaths: [], dependsOn: [],
      createdAt: now, updatedAt: now };
    pm.createWorkItem(item);
    const result = verifyWorkItem({ pmStore: pm, project }, { workItemIdOrTitle: item.id, by: "operator" });
    expect(result.verdict).toBe("passed");
    expect(result.repositoryPath).toBe(second);
    pm.createWorkItem({ ...item, id: "unknown", repository: "missing" });
    const unknown = verifyWorkItem({ pmStore: pm, project }, { workItemIdOrTitle: "unknown", by: "operator" });
    expect(unknown.verdict).toBe("unverifiable");
  });

  it("uses the same local repository for wiki commands and their provenance", () => {
    const { project, wiki, second } = fixture();
    project.repositories = [{ url: "https://example.test/remote", role: "remote" }, project.repositories[1]];
    project.projectContext = buildProjectContext(project);
    ensureDefaultWikiPages(wiki, project.id, project.name, project.repositories, project);
    const page = wiki.getPageBySlug(project.id, "dev-setup")!.contentMd;
    expect(page).toContain(second);
    expect(page).toContain("make check");
  });
});
