import { describe, expect, it } from "vitest";
import { declaredScopePaths } from "../../src/application/pm/execute-work-item.js";

describe("declared scope expands wildcard directories (suite 25 / s25r43 beat 5)", () => {
  it("allows files under internal/client/*.go and named entry files", () => {
    const item = {
      id: "leaf",
      projectId: "p",
      title: "svc-cli-001",
      description:
        "Implement CLI client. Target files: cmd/client/main.go (entry point), internal/client/*.go (HTTP client, request logic, output formatting).",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: ["File(s) under internal/client/ implement an HTTP GET to /healthz"],
      dependsOn: [],
      createdAt: "",
      updatedAt: "",
    } as never;
    const paths = declaredScopePaths(item);
    expect(paths).toContain("cmd/client/main.go");
    expect(paths).toContain("internal/client/");
  });
  it("allows the root Makefile when the leaf must pass the declared make target", () => {
    const item = {
      id: "leaf2", projectId: "p", title: "svc-cli-001",
      description: "Implement the Go CLI client in cmd/client/main.go. The check command is `make check` in the core repository. The implementation must compile and pass all linters invoked by the repository's declared check target.",
      status: "todo", priority: 0, sortOrder: 0, acceptanceCriteria: ["Running `make check` exits 0"], dependsOn: [], createdAt: "", updatedAt: "",
    } as never;
    expect(declaredScopePaths(item)).toContain("Makefile");
  });
});
