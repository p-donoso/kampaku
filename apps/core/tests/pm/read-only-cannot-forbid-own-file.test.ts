import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { inferReadOnlyJob } from "../../src/application/pm/deliverable-requirements.js";

/**
 * **A leaf that owes a file the checkout does not hold is not a read-only leaf (BOARD F-194).**
 *
 * Suite 21's `s21r7` (2026-12-07) measured it on the leaf that carried the suite's failing-before half. Its
 * description reads as evidence — *"`npm test` was executed from the checkout root and the complete output is quoted
 * verbatim"* — because the leaf's job *is* to add the failing test and then quote the run. Its criteria, though, say
 * plainly what it must produce:
 *
 *   - *"The new file `test/compound-duration.test.js` contains cases asserting `parseDuration('1h30m') === 5400` …"*
 *   - *"Only `test/compound-duration.test.js` was added by this job; `src/duration.js` is unchanged …"*
 *
 * It was dispatched `readOnly: true`, `requiresDeliverables: false`. The write boundary then refused the one file the
 * leaf existed to write — correctly, per its own rule — and the job died `WORKER_INCOMPLETE_MUTATIONS` with one
 * policy refusal and nothing landed. A leaf cannot be forbidden to write the file its criteria require.
 *
 * The rule is read from the **checkout**, not from the prose: a criterion that names a path the checkout does not hold
 * and says it must exist, contain something or have been added is a deliverable, and a job that owes a deliverable is
 * not read-only. A criterion naming a path the checkout already holds is a presence assertion and stays read-only,
 * which is the case this must not break (BOARD F-145).
 */
describe("a read-only dispatch cannot forbid the leaf's own file (suite 21 / s21r7)", () => {
  let checkout: string | undefined;
  afterEach(() => {
    if (checkout) rmSync(checkout, { recursive: true, force: true });
    checkout = undefined;
  });

  function fixture(files: Record<string, string>) {
    checkout = mkdtempSync(join(tmpdir(), "kampaku-readonly-deliverable-"));
    for (const [path, contents] of Object.entries(files)) {
      const absolute = join(checkout, path);
      mkdirSync(join(absolute, ".."), { recursive: true });
      writeFileSync(absolute, contents);
    }
    return checkout;
  }

  const measuredProse =
    "npm test was executed from the checkout root and the complete output is quoted verbatim in the completion " +
    "report with its exit status, showing every existing case name and that none of them failed.";

  it("refuses to read a leaf that owes an absent file as read-only", () => {
    const path = fixture({ "src/duration.js": "module.exports = {};\n" });
    const criteria = [
      "The new file test/compound-duration.test.js contains cases asserting parseDuration('1h30m') === 5400.",
      "Only test/compound-duration.test.js was added by this job; src/duration.js is unchanged.",
    ];
    expect(
      inferReadOnlyJob(measuredProse, criteria, [], path),
      "the file it must produce does not exist, so the job must be allowed to write it",
    ).toBe(false);
    expect(
      inferReadOnlyJob(measuredProse, criteria),
      "without a checkout the prior reading stands: absence of knowledge is not a licence",
    ).toBe(true);
  });

  it("reads the splitter's own presence criterion the same way", () => {
    const path = fixture({ "src/duration.js": "module.exports = {};\n" });
    expect(inferReadOnlyJob("Verify only.", ["file exists at test/compound-duration.test.js"], [], path)).toBe(false);
  });

  it("keeps a presence assertion about a file the checkout already holds", () => {
    // F-145: the platform can answer this one itself, and dispatching it read-only is right.
    const path = fixture({ "packages/contract/package.json": "{}\n" });
    expect(
      inferReadOnlyJob("Verify only.", ["file exists at packages/contract/package.json"], [], path),
    ).toBe(true);
  });

  it("leaves a leaf that names no path alone", () => {
    // The control: the reading is unchanged for the shape it was written for, so evidence-only work stays read-only
    // whether or not the caller holds a checkout.
    const path = fixture({ "src/duration.js": "module.exports = {};\n" });
    const criteria = ["The completion report quotes the three regex literals from src/duration.js with line context."];
    expect(inferReadOnlyJob(measuredProse, criteria, [], path)).toBe(true);
    expect(inferReadOnlyJob(measuredProse, criteria)).toBe(true);
  });
});
