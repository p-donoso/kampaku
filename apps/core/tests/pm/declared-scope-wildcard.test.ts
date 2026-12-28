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
  it("allows the root Makefile when the leaf must pass a custom go-build/go-test make target", () => {
    const item = {
      id: "leaf3", projectId: "p", title: "health-service CLI",
      description: "Implement the Go CLI in cmd/health-cli/main.go and add its target so make go-build and make go-test pass.",
      status: "todo", priority: 0, sortOrder: 0,
      acceptanceCriteria: ["`make go-build` exits 0 and produces health-cli", "`make go-test` exits 0"],
      dependsOn: [], createdAt: "", updatedAt: "",
    } as never;
    expect(declaredScopePaths(item)).toContain("Makefile");
  });

  it("includes a directory the work item names even before that directory exists (suite 25 / s25r54 beat 5)", () => {
    const item = {
      id: "leaf4",
      projectId: "p",
      title: "setup-dirs-and-skill",
      description:
        "Create the complete project directory structure including cmd/service/, cmd/cli/, internal/router/, internal/handler/, internal/store/, and internal/cli/ directories.",
      status: "todo",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: [
        "Directories cmd/service/, cmd/cli/, internal/router/, internal/handler/, internal/store/, internal/cli/ exist",
      ],
      dependsOn: [],
      createdAt: "",
      updatedAt: "",
    } as never;
    const paths = declaredScopePaths(item);
    expect(paths).toContain("cmd/service/");
    expect(paths).toContain("internal/router/");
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
