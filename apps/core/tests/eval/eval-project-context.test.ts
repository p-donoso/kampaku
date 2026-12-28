import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { buildProjectContext, projectContextForAudience, projectFactsFingerprint, refreshProjectContext, relocateProjectContext } from "../../src/application/project-context.js";
import { constrainPlanToProject, resolveProjectJobContext } from "../../src/application/pm/project-repository.js";
import { planGoal } from "../../src/planner/plan.js";
import type { ProjectRecord } from "../../src/persistence/store.js";

const dirs: string[] = [];
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("project context reaches decisions with evidence", () => {
  it("carries scoped facts into planning and execution, and fingerprints the preview", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kampaku-context-eval-"));
    dirs.push(dir);
    writeFileSync(join(dir, "package.json"), JSON.stringify({ packageManager: "pnpm@10", bin: "cli.js", scripts: { test: "node --test" } }));
    const url = pathToFileURL(dir).href;
    const now = new Date().toISOString();
    const project: ProjectRecord = { id: "p", slug: "p", name: "Project", status: "active",
      repositories: [{ url, role: "service" }], createdAt: now, updatedAt: now };
    project.projectContext = buildProjectContext(project, { constraints: ["No network"], deployment: ["Private"] });
    expect(project.projectContext.fields.projectType).toMatchObject({ state: "discovered", value: ["tooling"] });
    const context = resolveProjectJobContext(project);
    let prompt = "";
    const result = await planGoal({ objective: "Fix a bug", plannerMode: "llm", projectContext: context,
      planner: { chat: async messages => {
        prompt = messages[1].content as string;
        return { content: JSON.stringify({ tasks: [{ title: "Fix", prompt: "Fix the bug", repositoryRole: "service", acceptanceCriteria: ["Tests pass"] }] }) };
      } } });
    const sent = JSON.parse(prompt);
    expect(sent.project.facts.fields.constraints).toMatchObject({ value: ["No network"], state: "declared" });
    expect(sent.project.facts.fields.deployment).toBeUndefined();
    expect(sent.project.facts.repositories[0].checks.value[0].command).toBe("pnpm run test");
    const task = constrainPlanToProject(result.task, project, context);
    expect(task.prompt).toContain("No network");
    expect(task.prompt).toContain('"state":"discovered"');
    const fingerprint = projectFactsFingerprint(projectContextForAudience(project, "planning"));
    project.projectContext = refreshProjectContext(project, { constraints: ["Network approved"] });
    expect(projectFactsFingerprint(projectContextForAudience(project, "planning"))).not.toBe(fingerprint);
    expect(projectContextForAudience(project, "shipment").fields).toHaveProperty("deployment");
  });

  it("preserves portable repository identity and invalidates relocated evidence", () => {
    const dir = mkdtempSync(join(tmpdir(), "kampaku-context-relocate-"));
    dirs.push(dir);
    writeFileSync(join(dir, "go.mod"), "module example.test/one\n");
    const oldUrl = pathToFileURL(dir).href;
    const newUrl = pathToFileURL(dir + "-moved").href;
    const now = new Date().toISOString();
    const project: ProjectRecord = { id: "p", slug: "p", name: "Project", status: "active",
      repositories: [{ url: oldUrl }], createdAt: now, updatedAt: now };
    const context = buildProjectContext(project, { risks: ["Legacy"] });
    const moved = relocateProjectContext(context, oldUrl, newUrl);
    expect(moved.repositories[0].id).toBe(context.repositories[0].id);
    expect(moved.repositories[0].toolchains).toMatchObject({ state: "stale", previousState: "discovered" });
    expect(moved.repositories[0].toolchains.sources[0]).toContain(newUrl);
    expect(moved.fields.risks.value).toEqual(["Legacy"]);
  });
});
