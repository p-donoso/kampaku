import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createProject, discoverProjectToolchain, updateProject } from "../../src/application/projects.js";
import { getProjectOverview } from "../../src/application/pm/dashboard.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { createDb } from "../../src/persistence/db.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **Toolchain discovery is a property of the project, read back by the surfaces (BOARD F-136).**
 *
 * Measured 2026-11-05 on suite 18's `s18r2`: the applied plan was correct, but `GET /api/v1/projects/<slug>`
 * carried no field that stated the discovered toolchain, so each surface re-derived it and two surfaces could
 * disagree about the same checkout. The project now records the checks its primary local checkout declares —
 * command plus the file that justifies it — and the same record is what REST and the CLI read back.
 */
describe("a project records the toolchain its checkout declares", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function dir(prefix: string): string {
    const path = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(path);
    return path;
  }

  function checkout(name: string, files: Record<string, string>): string {
    const root = dir(`kampaku-toolchain-${name}-`);
    for (const [relative, content] of Object.entries(files)) {
      const full = join(root, relative);
      mkdirSync(join(full, ".."), { recursive: true });
      writeFileSync(full, content);
    }
    return root;
  }

  function setup() {
    const data = dir("kampaku-toolchain-data-");
    const { db } = createDb(join(data, "kampaku.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    return { store, pmStore, agentStore };
  }

  it("discovers the checkout's own checks and persists them on the project", () => {
    const { store, pmStore, agentStore } = setup();
    const node = checkout("node", {
      "package.json": JSON.stringify({ name: "demo", packageManager: "npm@10", scripts: { test: "node --test", lint: "eslint ." } }),
    });

    const project = createProject(store, {
      slug: "demo",
      name: "Demo",
      repositories: [{ url: `file://${node}`, role: "core" }],
    });

    expect(project.toolchain?.repository).toBe(`file://${node}`);
    expect(project.toolchain?.checks.map((check) => check.name)).toEqual(["test", "lint"]);
    expect(project.toolchain?.checks[0]?.command).toContain("test");

    // The stored record is what a later read returns, not a second walk of the checkout.
    const readBack = store.getProjectBySlug("demo");
    expect(readBack?.toolchain).toEqual(project.toolchain);
    const overview = getProjectOverview(store, pmStore, "demo");
    expect(overview?.project.toolchain).toEqual(project.toolchain);
    void agentStore;
  });

  it("recomputes the toolchain when the linked repository changes", () => {
    const { store, agentStore } = setup();
    const first = checkout("first", { "package.json": JSON.stringify({ packageManager: "npm@10", scripts: { test: "node --test" } }) });
    const second = checkout("second", {
      Makefile: "check:\n\tpython3 -m unittest\n",
      "pyproject.toml": "[project]\nname = \"demo\"\n",
    });

    createProject(store, { slug: "demo", name: "Demo", repositories: [{ url: `file://${first}`, role: "core" }] });
    const updated = updateProject(store, agentStore, "demo", {
      repositories: [{ url: `file://${second}`, role: "core" }],
    });

    expect(updated.toolchain?.repository).toBe(`file://${second}`);
    expect(updated.toolchain?.checks.length).toBeGreaterThan(0);
    expect(updated.toolchain?.checks.some((check) => check.command.includes("check"))).toBe(true);
  });

  it("states nothing rather than inventing a toolchain when the checkout declares none", () => {
    const { store } = setup();
    const empty = checkout("empty", { "README.md": "# nothing declared\n" });
    const project = createProject(store, {
      slug: "quiet",
      name: "Quiet",
      repositories: [{ url: `file://${empty}`, role: "core" }],
    });
    expect(project.toolchain).toBeUndefined();
    expect(discoverProjectToolchain([{ url: `file://${empty}`, role: "core" }])).toBeUndefined();
  });
});
