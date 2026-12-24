import { describe, expect, it } from "vitest";
import { evaluateJobCheckResults } from "../../src/application/pm/work-item-checks.js";

/**
 * **A check that is exactly as red as it was is not a check that did not run (BOARD F-211).**
 *
 * Suite 21's `s21r12`, on the read-only baseline leaf that opens the chalk upgrade. Beat 3 deliberately leaves the
 * checkout red — `17 tests / 16 pass / 1 fail` — and every leaf after it inherits that. The leaf ran `npm test`,
 * recorded the failure, quoted it, and wrote nothing; the closure gate refused it
 * `checks_not_run: Required checks not run: test`, twice.
 *
 * `evaluateJobCheckResults` already knew that red-then-red is not a regression: `failed` excluded a check the baseline
 * had excused. What it did with the leftovers was the defect — an excused check was still in `unmet`, so the message that
 * came out was the *other* sentence, about a check the job had run and whose output it had quoted.
 */
describe("a required check the baseline excuses", () => {
  it("lets a job close when the check is as red as it found it", () => {
    expect(
      evaluateJobCheckResults(["test"], { test: false }, { test: false }),
      "ran, red before, red now: the state the leaf was sent into",
    ).toMatchObject({ ok: true });
  });

  it("still refuses a check that went from green to red", () => {
    const result = evaluateJobCheckResults(["test"], { test: false }, { test: true });
    expect(result).toEqual({ ok: false, message: "Required checks failed: test." });
  });

  it("still refuses a job with no baseline that leaves the check red", () => {
    expect(evaluateJobCheckResults(["test"], { test: false }, undefined)).toEqual({
      ok: false,
      message: "Required checks failed: test.",
    });
  });

  it("says the check did not run when it did not run", () => {
    expect(evaluateJobCheckResults(["test"], {}, { test: false }), "no result at all is not an excuse").toEqual({
      ok: false,
      message: "Required checks not run: test.",
    });
  });

  it("passes when every required check is green", () => {
    expect(evaluateJobCheckResults(["test"], { test: true }, undefined)).toMatchObject({ ok: true });
  });
});
