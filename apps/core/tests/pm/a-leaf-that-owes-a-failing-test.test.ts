import { describe, expect, it } from "vitest";
import { expectsFailingCheck } from "../../src/application/pm/leaf-checks.js";

/**
 * **A red-baseline leaf is not failed for the test it was told to write (BOARD F-210).**
 *
 * Suite 21's beat 3 asks for a test and no code change: *"Add a test … but do not change its behavior."* On `s21r12` the
 * plan wrote that leaf correctly — *"TEST-ONLY change … that failure is the deliverable: a red baseline"* — and the
 * worker still failed the job `WORKER_CHECKS_INCOMPLETE: Required checks failed: test`, then opened a triage blocker.
 *
 * The reading was one word wide. `expectsFailingCheck` requires both halves: the text must ask for a failing outcome
 * **and** assert nothing green. Its third criterion said *"every **pre-existing** test still passing: the number of
 * failing tests is exactly 1"* — the sentence a red-baseline leaf uses to say it broke nothing else — and
 * `SUCCESS_ASSERTION` counted *passing* as a demand for a green check.
 */
describe("a leaf that owes a failing test", () => {
  const description =
    "TEST-ONLY change, and only after leaf 1's completion report confirms the defect by observation. Append exactly one " +
    "test asserting `assert.equal(totalLine(3600), \"1h\")`. Today that assertion fails because totalLine emits " +
    "\"1h 0m\"; that failure is the deliverable: a red baseline that documents the defect executably so it cannot " +
    "regress silently. Do NOT modify anything under src/.";

  const redBaselineCriteria = [
    "test/report.test.js contains exactly one new test whose assertion is `assert.equal(totalLine(3600), \"1h\")`.",
    "The completion report quotes verbatim the tail of `npm test` showing the new test failing with the `'1h 0m' !== '1h'` comparison.",
    "The same quoted `npm test` output shows every pre-existing test still passing: the number of failing tests is exactly 1 and it is the newly added one.",
    "The completion report cites the platform-recorded diff showing test/report.test.js as the only modified path.",
  ];

  it("is read as expecting a red check", () => {
    expect(
      expectsFailingCheck({
        title: "Pin hours-only rendering of the duration total with a red-baseline test",
        description,
        acceptanceCriteria: redBaselineCriteria,
      }),
    ).toBe(true);
  });

  it("keeps a repair leaf a repair, because its success assertion is about the whole check", () => {
    expect(
      expectsFailingCheck({
        title: "Fix the whole-hour rendering",
        description: "The total line currently emits \"1h 0m\" for 3600 and it must emit \"1h\".",
        acceptanceCriteria: [
          "The new assertion `assert.equal(totalLine(3600), \"1h\")` fails before the change.",
          "`npm test` exits 0 after the change.",
        ],
      }),
    ).toBe(false);
  });

  it("keeps a leaf with no stated expectation out of the red-baseline reading", () => {
    expect(
      expectsFailingCheck({
        title: "Add coverage for the formatter",
        description: "Add cases for the totals formatter.",
        acceptanceCriteria: ["test/report.test.js contains cases for the totals formatter."],
      }),
    ).toBe(false);
  });
});
