import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { executeCodingTool } from "../src/tools/file-tools.js";
import { evaluateWorkerCompletion } from "../src/tools/mutation-outcome.js";

/**
 * **A job that was never allowed to write is not failed for not writing (BOARD F-200).**
 *
 * Suite 21's tenth run, `s21r10`. The reproduction leaf's own text reads *"Do not modify any files"* and its criteria
 * close with *"No files are modified"*, so Core read it correctly — `readOnly: true`, `requiresDeliverables: false`.
 * The write boundary refused the one write the job attempted, and the completion check then failed the job with
 * `WORKER_INCOMPLETE_MUTATIONS` **on a leaf that was never allowed to write**. Two dispatches in a row; each failure
 * opened a blocker, each blocker opened a triage item, and one gate on the triage stopped the run three steps short of
 * the fix.
 */
describe("a refused write does not fail a read-only job", () => {
  it("lets a read-only job finish with its evidence in the summary", () => {
    expect(
      evaluateWorkerCompletion({
        requiresDeliverables: false,
        failedMutations: 0,
        successfulMutations: 0,
        policyRefusals: ["This job is read-only: its work item asks for observation and verification, so it may not write x.js."],
      }),
    ).toBeUndefined();
  });

  it("still fails a writing job whose only attempts were refused", () => {
    const failure = evaluateWorkerCompletion({
      requiresDeliverables: true,
      failedMutations: 0,
      successfulMutations: 0,
      policyRefusals: ["The plan freezes src/report.js: it must not be modified by this job."],
    });
    expect(failure?.code).toBe("WORKER_INCOMPLETE_MUTATIONS");
  });
});

/**
 * **A freeze is enforced as written, and an absolute path inside the checkout is inside it (BOARD F-201, F-202).**
 *
 * The same run. The reproduction leaf — whose whole job is to observe a checkout and leave it byte-identical — was
 * dispatched with `frozenPaths: ["**\/*"]`, and the freeze check compared entries by exact string equality, so the
 * plan's own declaration froze nothing. Separately, a job that had been told where the project lives wrote
 * `write_file` with the **repository root** as its path and was told that "the host, the home directory, system paths
 * and every other project are outside it, including through `..`, an absolute path" — about a path that is the
 * checkout. Both refusals were the boundary being right about the write and wrong about the reason.
 */
describe("the write boundary answers the path it was given", () => {
  function checkout() {
    const root = mkdtempSync(join(tmpdir(), "kampaku-s21r10-"));
    mkdirSync(join(root, "src"), { recursive: true });
    writeFileSync(join(root, "src", "duration.js"), "module.exports = {};\n");
    return root;
  }

  it("resolves an absolute path inside the checkout instead of calling it an escape", async () => {
    const root = checkout();
    const result = await executeCodingTool("read_file", { path: join(root, "src", "duration.js") }, root);
    expect(result).toContain("module.exports");
  });

  it("names the checkout itself as the reason when the path is the root", async () => {
    const root = checkout();
    await expect(executeCodingTool("write_file", { path: root, content: "x\n" }, root)).rejects.toThrow(
      /that is this job's checkout itself, not a file inside it/i,
    );
  });

  it("still refuses an absolute path outside the checkout", async () => {
    const root = checkout();
    const outside = mkdtempSync(join(tmpdir(), "kampaku-s21r10-outside-"));
    await expect(
      executeCodingTool("write_file", { path: join(outside, "landed.md"), content: "x\n" }, root),
    ).rejects.toThrow(/boundary is this job's own checkout/i);
  });

  it("freezes everything under a `**/*` the plan wrote, rather than freezing nothing", async () => {
    const root = checkout();
    const { assertPathNotFrozen, isPolicyRefusal } = await import("../src/tools/file-tools.js");
    for (const frozen of ["**/*", "*", "src/"]) {
      let refused = false;
      try {
        assertPathNotFrozen("src/duration.js", [frozen]);
      } catch (error) {
        refused = isPolicyRefusal(error);
      }
      expect(refused, `${frozen} must freeze src/duration.js`).toBe(true);
    }
    // The exact path still works, and a name nobody froze stays writable.
    expect(() => assertPathNotFrozen("src/duration.js", ["src/duration.js"])).toThrow(/freezes/);
    expect(() => assertPathNotFrozen("test/report.test.js", ["src/duration.js"])).not.toThrow();
  });

  it("leaves the checkout byte-identical after every refusal", async () => {
    const root = checkout();
    const before = readFileSync(join(root, "src", "duration.js"), "utf8");
    await expect(executeCodingTool("write_file", { path: root, content: "x\n" }, root)).rejects.toThrow();
    expect(readFileSync(join(root, "src", "duration.js"), "utf8")).toBe(before);
  });
});
