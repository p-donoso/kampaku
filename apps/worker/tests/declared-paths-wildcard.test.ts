import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredPathsFromPrompt } from "../src/executor/model-agent.js";
import { executeCodingTool } from "../src/tools/file-tools.js";

describe("worker declared paths expand wildcard directories (suite 25 / s25r43 beat 5)", () => {
  it("lets test/integration/*.go declare the top-level test directory", () => {
    const paths = declaredPathsFromPrompt(
      "Target files: test/integration/*.go (test suite, setup/teardown, test case).",
    );
    expect(paths).toContain("test/integration/");
  });
});

describe("worker named-directory paths (suite 25 / s25r54 beat 5)", () => {
  it("declares directory tokens from the work item so a greenfield top-level directory may be created", async () => {
    const prompt =
      "Create the complete project directory structure including cmd/service/, cmd/cli/, internal/router/, " +
      "internal/handler/, internal/store/, and internal/cli/ directories.";
    const paths = declaredPathsFromPrompt(prompt);
    expect(paths).toContain("cmd/service/");
    expect(paths).toContain("internal/router/");

    const root = mkdtempSync(join(tmpdir(), "kampaku-declared-dirs-"));
    try {
      writeFileSync(join(root, "README.md"), "# seed\n");
      await executeCodingTool(
        "write_file",
        { path: "cmd/service/main.go", content: "package main\n" },
        root,
        { declaredPaths: paths },
      );
      expect(readFileSync(join(root, "cmd", "service", "main.go"), "utf8")).toContain("package main");
      mkdirSync(join(root, "internal"), { recursive: true });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
