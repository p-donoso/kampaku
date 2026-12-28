import { afterEach, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { Hono } from "hono";
import { createBodyFieldGuard } from "../../src/api/request-body.js";
import { registerProjectContextRoutes } from "../../src/api/project-context-routes.js";
import { createProject, updateProject } from "../../src/application/projects.js";
import { buildProjectContext, currentProjectContext, projectContextForAudience } from "../../src/application/project-context.js";
import { createDb } from "../../src/persistence/db.js";
import { Store, type ProjectRecord } from "../../src/persistence/store.js";
import { AgentStore } from "../../src/persistence/agent-store.js";

const dirs: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "kampaku-context-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });
function write(root: string, path: string, content: string) {
  const full = join(root, path);
  mkdirSync(join(full, ".."), { recursive: true });
  writeFileSync(full, content);
}
function record(urls: string[]): ProjectRecord {
  const now = new Date().toISOString();
  return { id: "project-1", slug: "example", name: "Example", status: "active",
    repositories: urls.map((url, i) => ({ url, role: i ? "service" : "primary" })),
    createdAt: now, updatedAt: now };
}
const url = (path: string) => pathToFileURL(path).href;

describe("project context", () => {
  it("keeps unknowns explicit for a greenfield or inaccessible repository", () => {
    const project = record(["https://example.invalid/repo.git"]);
    const context = buildProjectContext(project);
    expect(context.fields.projectType).toMatchObject({ value: null, state: "unknown", verifiedAt: null });
    expect(context.repositories[0].access.state).toBe("unknown");
    expect(context.repositories[0].checks.value).toBeNull();
    expect(context.repositories[0].role).toMatchObject({ value: "primary", state: "declared" });
    expect(buildProjectContext(record([url(join(temp(), "missing"))])).repositories[0].access.value).toBe("unavailable");
  });

  it("discovers a polyglot monorepo without inventing commands", () => {
    const root = temp();
    write(root, "package.json", JSON.stringify({ packageManager: "npm@10.0.0", workspaces: ["packages/*"], scripts: { test: "node --test" } }));
    write(root, "packages/api/pyproject.toml", "[project]\nname = 'api'\n");
    write(root, "packages/api/Makefile", "test:\n\tpython -m unittest\n");
    write(root, "packages/api/main.py", "pass\n");
    write(root, "tsconfig.json", "{}");
    const context = buildProjectContext(record([url(root)]));
    expect(context.fields.architecture).toMatchObject({ value: ["monorepo"], state: "discovered" });
    const repo = context.repositories[0];
    expect(repo.languages.value).toEqual(expect.arrayContaining(["Python", "TypeScript"]));
    expect(repo.checks.value).toEqual(expect.arrayContaining([
      expect.objectContaining({ command: "npm run test", directory: ".", evidence: "package.json scripts.test" }),
      expect.objectContaining({ command: "make test", directory: "packages/api" }),
    ]));
    expect(repo.checks.verifiedAt).toBeNull();
    expect(repo.checks.sources.length).toBeGreaterThan(0);
    expect(repo.revision.state).toBe("unknown");
  });

  it("records Python packaging in a polyglot repository with setup.cfg", () => {
    const root = temp();
    write(root, "engine/go.mod", "module example.test/engine\ngo 1.22\n");
    write(root, "pycal/setup.cfg", "[metadata]\nname = pycal\n");
    write(root, "pycal/Makefile", "check:\n\tpython3 -m unittest discover -s tests\n");
    const repo = buildProjectContext(record([url(root)])).repositories[0];
    expect(repo.toolchains.value).toEqual(expect.arrayContaining(["Go", "Python"]));
    expect(repo.toolchains.sources).toContain(url(root) + "#pycal/setup.cfg");
    expect(repo.checks.value).toEqual(expect.arrayContaining([
      expect.objectContaining({ command: "make check", directory: "pycal" }),
    ]));
  });

  it("uses the declared package manager and leaves an unproven runner unknown", () => {
    const root = temp();
    write(root, "package.json", JSON.stringify({ scripts: { test: "node --test" } }));
    expect(buildProjectContext(record([url(root)])).repositories[0].checks.state).toBe("unknown");
    write(root, "pnpm-lock.yaml", "lockfileVersion: '9.0'\n");
    expect(buildProjectContext(record([url(root)])).repositories[0].checks.value).toEqual([
      expect.objectContaining({ command: "pnpm run test", runnerEvidence: "pnpm-lock.yaml" }),
    ]);
  });

  it("tracks separate brownfield repositories and marks changed evidence stale", () => {
    const service = temp(), client = temp();
    write(service, "go.mod", "module example.test/service\n");
    write(service, "Makefile", "test:\n\tgo test ./...\n");
    write(client, "Cargo.toml", "[package]\nname = 'client'\n");
    execFileSync("git", ["-C", service, "init", "-q"]);
    execFileSync("git", ["-C", service, "add", "."]);
    execFileSync("git", ["-C", service, "-c", "user.name=Test", "-c", "user.email=test@example.test", "commit", "-qm", "initial"]);
    const project = record([url(service), url(client)]);
    project.projectContext = buildProjectContext(project);
    expect(project.projectContext.fields.architecture.value).toEqual(["multi-repository"]);
    expect(project.projectContext.repositories[0].revision.state).toBe("verified");
    expect(project.projectContext.repositories[0].id).not.toBe(project.projectContext.repositories[1].id);
    write(service, "Makefile", "test:\n\tgo test ./changed/...\n");
    const stale = currentProjectContext(project);
    expect(stale.repositories[0].checks).toMatchObject({ state: "stale", previousState: "discovered" });
    expect(stale.repositories[1].toolchains.state).toBe("discovered");
    expect(stale.repositories[0].access.state).toBe("stale");
    expect(currentProjectContext(project, Date.now() + 48 * 3600_000).repositories[1].toolchains.state).toBe("stale");
  });

  it("persists declarations, refreshes evidence and projects only relevant fields", async () => {
    const root = temp();
    write(root, "package.json", JSON.stringify({ packageManager: "npm@10.0.0", scripts: { test: "node --test" } }));
    const connection = createDb(join(temp(), "db.sqlite"));
    try {
      const store = new Store(connection.db);
      const project = createProject(store, { name: "Example", repositories: [{ url: url(root), role: "primary" }] });
      const app = new Hono();
      app.use("*", createBodyFieldGuard(() => app.routes));
      registerProjectContextRoutes(app, store);
      const endpoint = `/api/v1/projects/${project.slug}/context`;
      const patch = (body: unknown) => app.request(endpoint, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      expect((await patch({ risks: ["Legacy dependency"], constraints: ["Offline only"], deployment: ["Private server"] })).status).toBe(200);
      expect((await patch({ invented: ["x"] })).status).toBe(400);
      expect((await patch({ risks: "untyped" })).status).toBe(400);
      expect((await patch({ projectType: ["poetry"] })).status).toBe(400);
      const before = store.getProject(project.id)!;
      expect(before.projectContext?.fields.risks).toMatchObject({ value: ["Legacy dependency"], state: "declared" });
      const planning = projectContextForAudience(before, "planning");
      const execution = projectContextForAudience(before, "execution", url(root));
      const shipment = projectContextForAudience(before, "shipment");
      expect(planning.fields).toHaveProperty("constraints");
      expect(execution.fields).not.toHaveProperty("deployment");
      expect(shipment.fields).toHaveProperty("deployment");
      const observed = before.projectContext!.fields.risks.observedAt;
      write(root, "package.json", JSON.stringify({ packageManager: "npm@10.0.0", scripts: { test: "node --test --test-reporter spec" } }));
      expect((await (await app.request(endpoint)).json() as any).repositories[0].checks.state).toBe("stale");
      expect((await app.request(endpoint + "/refresh", { method: "POST" })).status).toBe(200);
      const refreshed = store.getProject(project.id)!;
      expect(refreshed.projectContext?.repositories[0].checks.state).toBe("discovered");
      expect(refreshed.projectContext?.fields.risks.observedAt).toBe(observed);
      expect((await patch({ risks: [] })).status).toBe(200);
      expect(store.getProject(project.id)?.projectContext?.fields.risks.state).toBe("unknown");
      expect((await app.request("/api/v1/projects/missing/context")).status).toBe(404);
      const agents = new AgentStore(connection.db);
      const second = temp();
      write(second, "go.mod", "module example.test/second\n");
      const updated = updateProject(store, agents, project.id, { repositories: [{ url: url(second), role: "service" }] });
      expect(updated.projectContext?.repositories[0].url).toBe(url(second));
      expect(updated.projectContext?.repositories[0].toolchains.value).toEqual(["Go"]);
      expect(updated.projectContext?.fields.constraints.value).toEqual(["Offline only"]);
    } finally { connection.close(); }
  });
});
