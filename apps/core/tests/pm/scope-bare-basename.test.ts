import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { shouldBlockDishonestSuccess } from "../../src/application/pm/done-honesty.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";

/**
 * Suite 25 `s25r46` beat 5 (F-295): the plan named `cli_test.go` without a directory, and the worker
 * placed it in `cmd/cli/cli_test.go` where the Go CLI package lives. Closure refused it
 * `files_changed_out_of_scope` even though the basename was exactly the declared deliverable.
 */
describe("a bare declared test filename allows the package path that carries it", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it("accepts cmd/cli/cli_test.go for declared cli_test.go", () => {
    root = mkdtempSync(join(tmpdir(), "kampaku-bare-scope-"));
    execFileSync("git", ["init", "-q", root]);
    execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "baseline"]);
    mkdirSync(join(root, "cmd", "cli"), { recursive: true });
    writeFileSync(join(root, "cmd", "cli", "cli_test.go"), "package main\n");
    writeFileSync(join(root, "main_test.go"), "package main\n");
    writeFileSync(join(root, "integration_test.go"), "package main\n");
    const workItem: WorkItemRecord = {
      id: "qa",
      projectId: "p",
      title: "QA",
      status: "in_progress",
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: ["`go test ./...` exits 0"],
      dependsOn: [],
      createdAt: "",
      updatedAt: "",
    };
    const block = shouldBlockDishonestSuccess(
      workItem,
      {
        jobId: "j",
        leaseId: "l",
        status: "succeeded",
        output: {
          summary: "tests",
          checkResults: { test: true },
          filesChanged: ["main_test.go", "cmd/cli/cli_test.go", "integration_test.go"],
        },
        finishedAt: "",
      },
      [],
      undefined,
      { requiredChecks: ["test"], checkoutPath: root, allowedPaths: ["main_test.go", "cli_test.go", "integration_test.go"] },
    );
    expect(block).not.toMatchObject({ code: "files_changed_out_of_scope" });
  });
});
