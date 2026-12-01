import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { KAMPAKU_TOOLS } from "../../src/agents/runtime/tools/index.js";
import { KAMPAKU_BUILTIN_DEFINITION } from "../../src/agents/definitions.js";
import { readSkillFromCatalog } from "../../src/persistence/skill-catalog.js";

const catalogDirectory = resolve(process.cwd(), "../../packages/contracts/skills");
const kampakuDefinition = KAMPAKU_BUILTIN_DEFINITION;

function readCatalogSkills() {
  return readdirSync(catalogDirectory)
    .map((directory) => readSkillFromCatalog(resolve(catalogDirectory, "../../.."), directory))
    .filter((skill) => skill !== undefined);
}

describe("skill catalog runtime contract", () => {
  it("keeps worker capabilities separate from callable skill tools", () => {
    const skills = new Map(readCatalogSkills().map((skill) => [skill.slug, skill]));
    const workerSkills = [
      "ai-prompt-engineering",
      "api-integration",
      "docs-writer",
      "github-admin",
      "kampaku-platform-dev",
      "nextjs-dev",
      "qa-testing",
      "security-review",
      "skill-builder",
      "system-architect",
    ];

    for (const slug of workerSkills) {
      const skill = skills.get(slug);
      expect(skill?.tools, slug).not.toContain("code-agent");
      expect(skill?.tools, slug).not.toContain("code.agent");
      expect(skill?.capabilities, slug).toContain("code.agent");
    }
    expect(skills.get("github-admin")?.capabilities).toContain("github.api");
  });

  it("exposes every internal skill tool to autonomous sessions", () => {
    const runtimeTools = new Set(KAMPAKU_TOOLS.map((tool) => tool.function.name));
    const missing = readCatalogSkills().flatMap((skill) =>
      skill.tools
        .filter((tool) => !runtimeTools.has(tool))
        .map((tool) => `${skill.slug}:${tool}`),
    );

    expect(missing).toEqual([]);
  });

  it("does not advertise duplicate tools inside a skill", () => {
    const duplicates = readCatalogSkills().flatMap((skill) => {
      const seen = new Set<string>();
      return skill.tools
        .filter((tool) => seen.has(tool))
        .map((tool) => `${skill.slug}:${tool}`);
    });

    expect(duplicates).toEqual([]);
  });

  it("teaches the three journaling channels explicitly", () => {
    const skills = new Map(readCatalogSkills().map((skill) => [skill.slug, skill.promptFragment]));

    expect(skills.get("workflow-memory")).toMatch(/private agent memory/i);
    expect(skills.get("workflow-memory")).toMatch(/superior journal/i);
    expect(skills.get("workflow-wiki")).toMatch(/shared.*knowledge/i);
    expect(skills.get("workflow-wiki")).toMatch(/evidence-backed/i);
    expect(skills.get("workflow-questions")).toMatch(/operational handoff/i);
    expect(skills.get("workflow-blockers")).toMatch(/exact symptom/i);
    expect(skills.get("workflow-blockers")).toMatch(/verification/i);
  });

  it("keeps Kampaku orchestrating and grants decomposition to the specialist skill", () => {
    const staffableTools = ["create_sub_agent", "delegate_to_agent"];
    const ownerOnlyTools = [
      "submit_intent",
      "update_project",
      "update_work_item",
      "update_sub_agent",
      "delete_sub_agent",
      "approve_plan",
      "execute_approved_plan",
    ];

    expect(kampakuDefinition.tools).toEqual(expect.arrayContaining(staffableTools));
    for (const tool of ownerOnlyTools) {
      expect(kampakuDefinition.tools).not.toContain(tool);
    }
    expect(kampakuDefinition.systemPrompt).toMatch(/do not execute code|do not mutate/i);
    const specialist = readCatalogSkills().find((skill) => skill.slug === "workflow-specialist-delegation");
    expect(specialist?.tools).toEqual(expect.arrayContaining(["submit_intent", "update_work_item", "create_sub_agent"]));
  });
});
