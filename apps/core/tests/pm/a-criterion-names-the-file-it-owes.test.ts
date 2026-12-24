import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredScopePaths } from "../../src/application/pm/execute-work-item.js";
import { shouldBlockDishonestSuccess } from "../../src/application/pm/done-honesty.js";
import { extractImpliedFilePaths } from "../../src/delegator/plan-validation.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";

/**
 * **A criterion that names the file it owes names a deliverable.**
 *
 * Suite 22's `s22r1`, leaf `d341cc4c` ("Implement composite duration parsing") had the description *"touches only
 * the parser and its test file"* and `ac-2` said *"New cases in `test/duration.test.js` …"*. The job wrote
 * `src/duration.js` and `test/duration.test.js`; the closure recorded `files_changed_out_of_scope:
 * test/duration.test.js`, because the allowed set was read from title and description alone. The plan's freeze
 * reader already drops a criteria-named path from the freeze, so the claim reader was judging the leaf by a
 * narrower scope than the plan that wrote it (BOARD F-224).
 *
 * The cases below are red against the old derivation: the inline `extractImpliedFilePaths([title, description])`
 * still refuses the test file, while the leaf's own criteria name it.
 */
function item(overrides: Partial<WorkItemRecord> = {}): WorkItemRecord {
  return {
    id: "leaf-1",
    projectId: "p1",
    title: "Implement composite duration parsing",
    description:
      "Extend parseDuration in src/duration.js so the composite form is accepted. It touches only the parser " +
      "and its test file and adds no dependency.",
    acceptanceCriteria: [
      "`npm test` passes, and the completion report quotes the run.",
      "New cases in test/duration.test.js assert parseDuration('1h30m') === 5400.",
      "package.json and package-lock.json declare no dependency beyond chalk and dotenv.",
    ],
    frozenPaths: ["package.json", "package-lock.json", "src/report.js", "src/cli.js"],
    status: "in_progress",
    priority: 0,
    sortOrder: 0,
    dependsOn: [],
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

describe("a criterion names the file it owes", () => {
  it("includes the criteria-named test file in the declared scope", () => {
    const paths = declaredScopePaths(item());
    expect(paths).toContain("src/duration.js");
    expect(paths).toContain("test/duration.test.js");
  });

  it("does not turn a frozen path named by a criterion into a writable one", () => {
    const paths = declaredScopePaths(item());
    expect(paths).not.toContain("package.json");
    expect(paths).not.toContain("package-lock.json");
  });

  it("does not subtract a frozen path that the leaf's own text asks for", () => {
    // Suite 22 `s22r11`: the plan declared `src/report.js` and `test/report.test.js` in frozenPaths while the
    // description asked the leaf to edit exactly those two; the job wrote them and closure refused both as out
    // of scope. The freeze reader drops a deliverable; the claim reader must use the same reading (F-239).
    const workItem = item({
      description:
        "Implement the contract in src/report.js and prove it in test/report.test.js. The CLI stays unchanged.",
      acceptanceCriteria: ["test/report.test.js asserts the contract."],
      frozenPaths: ["src/report.js", "test/report.test.js", "src/cli.js", "package.json"],
    });
    const paths = declaredScopePaths(workItem);
    expect(paths).toContain("src/report.js");
    expect(paths).toContain("test/report.test.js");
    expect(paths).not.toContain("src/cli.js");
    expect(paths).not.toContain("package.json");
  });

  it("includes the file that declares a test class the leaf orders new methods in", () => {
    // Suite 08 `s08r27`: the title named only `src/textstats/words.py`; the description ordered "new methods
    // in existing `WordsTest` class" and claimed "Only the two files named in the title change". The job wrote
    // `tests/test_words.py`, its `make check` passed, and closure refused the test file as out of scope.
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-named-symbol-"));
    try {
      for (const path of ["src/textstats/words.py", "tests/test_words.py"]) {
        mkdirSync(join(checkoutPath, path.split("/").slice(0, -1).join("/")), { recursive: true });
      }
      writeFileSync(join(checkoutPath, "src/textstats/words.py"), "def count_words(text):\n    return 0\n");
      writeFileSync(
        join(checkoutPath, "tests/test_words.py"),
        "import unittest\n\nclass WordsTest(unittest.TestCase):\n    pass\n",
      );
      const workItem = item({
        title: "Word frequency core: word_counts() in src/textstats/words.py with unit tests",
        description:
          "In `src/textstats/words.py` add `word_counts(text)`. Append stdlib-unittest methods to the existing " +
          "`WordsTest` class. Only the two files named in the title change.",
        acceptanceCriteria: ["New test methods appended to the existing `WordsTest` class are named in the output."],
        frozenPaths: [],
      });
      const paths = declaredScopePaths(workItem, checkoutPath);
      expect(paths).toContain("src/textstats/words.py");
      expect(paths).toContain("tests/test_words.py");
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("includes existing sibling package sources for a test leaf", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-test-sibling-"));
    try {
      mkdirSync(join(checkoutPath, "cmd", "client"), { recursive: true });
      writeFileSync(join(checkoutPath, "cmd", "client", "main.go"), "package main\nfunc main() {}\n");
      writeFileSync(join(checkoutPath, "cmd", "client", "healthz_test.go"), "package main\n");
      const workItem = item({
        title: "Add CLI tests in cmd/client/healthz_test.go",
        description:
          "Write tests in cmd/client/healthz_test.go for the CLI healthz subcommand using httptest to mock the server.",
        acceptanceCriteria: ["`make check` exits 0"],
        frozenPaths: [],
      });
      const paths = declaredScopePaths(workItem, checkoutPath);
      expect(paths).toContain("cmd/client/healthz_test.go");
      expect(paths).toContain("cmd/client/main.go");
      const result = shouldBlockDishonestSuccess(
        workItem,
        {
          jobId: "job-test-sibling",
          leaseId: "lease-test-sibling",
          status: "succeeded",
          output: {
            summary: "CLI tests added; main refactored for testability",
            checkResults: { test: true },
            filesChanged: ["cmd/client/main.go", "cmd/client/healthz_test.go"],
          },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath, allowedPaths: paths },
      );
      expect(result).not.toMatchObject({ code: "files_changed_out_of_scope" });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("includes an existing directory the leaf's description says it owns", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-owned-dir-"));
    try {
      mkdirSync(join(checkoutPath, "cmd", "client"), { recursive: true });
      writeFileSync(join(checkoutPath, "cmd", "client", "main.go"), "package main\nfunc main() {}\n");
      writeFileSync(join(checkoutPath, "cmd", "client", "healthz_test.go"), "package main\n");
      const workItem = item({
        title: "Add CLI tests in cmd/client/healthz_test.go",
        description:
          "Tests for the CLI subcommand sit with the CLI component owner, who owns cmd/client and its unit tests.",
        acceptanceCriteria: ["`make check` exits 0"],
        frozenPaths: [],
      });
      const paths = declaredScopePaths(workItem, checkoutPath);
      expect(paths).toContain("cmd/client/");
      const result = shouldBlockDishonestSuccess(
        workItem,
        {
          jobId: "job-owned-dir",
          leaseId: "lease-owned-dir",
          status: "succeeded",
          output: {
            summary: "CLI tests added; main refactored for testability",
            checkResults: { test: true },
            filesChanged: ["cmd/client/main.go", "cmd/client/healthz_test.go"],
          },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath, allowedPaths: paths },
      );
      expect(result).not.toMatchObject({ code: "files_changed_out_of_scope" });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("closes the leaf whose job changed both the parser and the test it owed", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-criteria-scope-"));
    try {
      for (const path of ["src/duration.js", "test/duration.test.js"]) {
        const absolute = join(checkoutPath, path);
        mkdirSync(join(checkoutPath, path.split("/")[0]!), { recursive: true });
        writeFileSync(absolute, "// present\n");
      }
      const workItem = item();
      const result = shouldBlockDishonestSuccess(
        workItem,
        {
          jobId: "job-owed-test",
          leaseId: "lease-owed-test",
          status: "succeeded",
          output: {
            summary: "the parser and its test landed",
            checkResults: { test: true },
            filesChanged: ["src/duration.js", "test/duration.test.js"],
          },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath, allowedPaths: declaredScopePaths(workItem) },
      );
      expect(result, "the criteria-named test file is in scope").not.toMatchObject({
        code: "files_changed_out_of_scope",
      });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("still refuses the test file when the scope is read from the description alone", () => {
    const workItem = item();
    const descriptionOnly = extractImpliedFilePaths(
      [workItem.title, workItem.description ?? ""].join("\n"),
    );
    expect(descriptionOnly).toContain("src/duration.js");
    expect(descriptionOnly, "the old reading is the defect this locks").not.toContain(
      "test/duration.test.js",
    );
    const blocked = shouldBlockDishonestSuccess(
      workItem,
      {
        jobId: "job-old-scope",
        leaseId: "lease-old-scope",
        status: "succeeded",
        output: {
          summary: "the parser and its test landed",
          checkResults: { test: true },
          filesChanged: ["src/duration.js", "test/duration.test.js"],
        },
        finishedAt: "",
      },
      [],
      undefined,
      { requiredChecks: ["test"], allowedPaths: descriptionOnly },
    );
    expect(blocked).toMatchObject({ code: "files_changed_out_of_scope" });
  });
});
