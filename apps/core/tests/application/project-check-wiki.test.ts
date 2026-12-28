import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createDb } from "../../src/persistence/db.js";
import { WikiStore } from "../../src/persistence/wiki-store.js";
import { buildProjectContext, refreshProjectContext } from "../../src/application/project-context.js";
import { ensureDefaultWikiPages } from "../../src/application/wiki/default-pages.js";
import type { ProjectRecord } from "../../src/persistence/store.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("generated development setup", () => {
  it("uses scoped declarations, refreshes generated pages and preserves edits", () => {
    const root = mkdtempSync(join(tmpdir(), "kampaku-wiki-checks-")); dirs.push(root);
    const checkout = join(root, "checkout"); mkdirSync(join(checkout, "api"), { recursive: true });
    writeFileSync(join(checkout, "api", "Makefile"), "test:\n\t@true\n");
    const now = new Date().toISOString();
    const project: ProjectRecord = { id: "p", slug: "p", name: "P", status: "active",
      repositories: [{ url: pathToFileURL(checkout).href }], createdAt: now, updatedAt: now };
    project.projectContext = buildProjectContext(project);
    const { db } = createDb(join(root, "test.db")); const wiki = new WikiStore(db);
    const seed = () => ensureDefaultWikiPages(wiki, project.id, project.name, project.repositories, project);
    seed();
    let page = wiki.getPageBySlug("p", "dev-setup")!;
    expect(page.contentMd).toContain("api::test | api |");
    writeFileSync(join(checkout, "api", "Makefile"), "lint:\n\t@true\n");
    project.projectContext = refreshProjectContext(project); seed();
    page = wiki.getPageBySlug("p", "dev-setup")!;
    expect(page.contentMd).toContain("api::lint");
    wiki.updatePageDirect(page.id, { contentMd: page.contentMd + "\nOperator note.\n" });
    writeFileSync(join(checkout, "api", "Makefile"), "test:\n\t@true\n");
    project.projectContext = refreshProjectContext(project); seed();
    expect(wiki.getPageBySlug("p", "dev-setup")!.contentMd).toContain("Operator note.");
  });
});
