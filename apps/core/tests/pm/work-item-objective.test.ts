import { describe, expect, it } from "vitest";
import { buildObjective } from "../../src/application/pm/execute-work-item.js";
import type { ProjectDocumentRecord } from "../../src/persistence/pm-store.js";

function document(overrides: Partial<ProjectDocumentRecord> = {}): ProjectDocumentRecord {
  return {
    id: "doc-1",
    projectId: "project-1",
    slug: "interface-contract-guidance",
    title: "Interface contract guidance",
    contentMd: "The CLI accepts a PATH operand and emits `lines`, `words`, `chars`, and `unique`.",
    status: "published",
    maturity: "planned",
    origin: "plan",
    createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z",
    ...overrides,
  };
}

describe("work item objective", () => {
  it("carries project-wide constraints into the worker objective", () => {
    const objective = buildObjective("Implement CLI", "Use HTTP.", [], [], "Use the Go standard library only.");
    expect(objective).toContain("Use the Go standard library only.");
    expect(buildObjective("Implement CLI")).not.toContain("Project brief and constraints");
  });

  it("carries published planned contract text to the worker objective", () => {
    const objective = buildObjective(
      "Implement the CLI",
      "Follow the product plan.",
      ["README.md exists."],
      [document()],
    );

    expect(objective).toContain("Authoritative planned contracts");
    expect(objective).toContain("interface-contract-guidance");
    expect(objective).toContain("accepts a PATH operand");
    expect(objective).toContain("README.md exists.");
  });

  it("omits archived, unapproved, non-plan, and unrelated project pages", () => {
    const objective = buildObjective("Implement the CLI", undefined, [], [
      document({ id: "archived", status: "archived", contentMd: "ARCHIVED CONTRACT" }),
      document({ id: "draft", status: "draft", contentMd: "DRAFT CONTRACT" }),
      document({ id: "knowledge", origin: "knowledge", contentMd: "KNOWLEDGE CONTRACT" }),
      document({ id: "unrelated", slug: "project-overview", title: "Overview", contentMd: "UNRELATED" }),
    ]);

    expect(objective).not.toContain("Authoritative planned contracts");
    expect(objective).not.toMatch(/ARCHIVED CONTRACT|DRAFT CONTRACT|KNOWLEDGE CONTRACT|UNRELATED/);
  });
});
