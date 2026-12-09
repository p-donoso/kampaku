import { describe, expect, it } from "vitest";
import { jobConcluded } from "../../src/application/pm/done-honesty.js";

/**
 * **A run the platform ended is not a report (BOARD F-214).**
 *
 * Suite 21's `s21r12`, beat 4. The chalk-upgrade job spent its last five iterations reading and was ended by the
 * platform (`stalledAfterDeliverables: true`). Its only completion entry opens *"## The platform ended this run … the run
 * was ended here rather than by the agent's own conclusion"* — and `dependencies.chalk` was exactly where it started.
 *
 * The gate that asks the emperor to accept a criterion read that entry as *a report is on record*, offered acceptance
 * first, the loop took it, and the leaf closed `done` on a run that never concluded. The record of not finishing is not a
 * report, and the gate's recommendation has to see the difference.
 */
describe("whether a job reached a conclusion", () => {
  it("says no for a run the platform ended", () => {
    expect(
      jobConcluded({
        status: "succeeded",
        output: {
          summary: "## The platform ended this run\n\nThe run reached its iteration limit before the agent concluded.",
          stalledAfterDeliverables: true,
        },
      } as never),
    ).toBe(false);
  });

  it("says no for one stopped at the iteration limit", () => {
    expect(jobConcluded({ status: "succeeded", output: { iterationLimitReached: true } } as never)).toBe(false);
  });

  it("says yes for a job that wrote its own conclusion", () => {
    expect(
      jobConcluded({
        status: "succeeded",
        output: { summary: "Upgraded chalk to 6.0.1 and converted src/cli.js to ESM; `npm test` exits 0." },
      } as never),
    ).toBe(true);
  });
});
