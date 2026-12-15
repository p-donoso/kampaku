import { describe, expect, it } from "vitest";
import { declaredPathsFromPrompt } from "../src/executor/model-agent.js";

describe("worker declared paths expand wildcard directories (suite 25 / s25r43 beat 5)", () => {
  it("lets test/integration/*.go declare the top-level test directory", () => {
    const paths = declaredPathsFromPrompt(
      "Target files: test/integration/*.go (test suite, setup/teardown, test case).",
    );
    expect(paths).toContain("test/integration/");
  });
});
