import { describe, expect, it } from "vitest";
import {
  jobWorkItemId,
  readDispatchRepetition,
  REPETITION_LIMIT,
} from "../../src/application/pm/dispatch-repetition.js";

/**
 * **One failure is not answered with more tree (BOARD F-195).**
 *
 * Suite 21's `s21r8` (2026-12-07) ended its beat with one failure and four work items. The verify leaf `c888776a` was
 * dispatched, and the job answered honestly that it could not do what the leaf asked — `git commit`, `node src/cli.js`,
 * `git rev-parse` — because a worker runs only the checks a repository declares:
 *
 *     WORKER_NO_DELIVERABLES — The task finished without writing or updating any files in the repository.
 *
 * The product's answer was to split the leaf in two, open a blocker triage item beside the slices, and dispatch the
 * surviving slice — which spent the same turn discovering the same wall. Every one of those items was new, so the
 * repetition guard, which counts dispatches per work item, saw a first attempt each time and never fired.
 *
 * A slice is a continuation of the leaf it was cut from, so it inherits that leaf's dispatches. That is the whole rule:
 * the guard fires on the second turn instead of the fifth, and the operator reads a decision — the leaf is blocked with
 * the count — rather than a third shape of the same attempt.
 */
describe("a split does not reset the count of failures (suite 21 / s21r8)", () => {
  const job = (id: string, workItemId: string, status: string) => ({
    id,
    status,
    input: { context: { workItemId } },
  });

  it("counts the dispatches of the leaf a slice was cut from", () => {
    const jobs = [
      job("j1", "verify-leaf", "failed"),
      job("j2", "verify-leaf", "succeeded"),
      job("j3", "slice-1", "queued"),
    ];
    const reading = readDispatchRepetition({
      jobs,
      workItemId: "slice-1",
      closed: false,
      lineage: ["verify-leaf"],
    });
    expect(reading.dispatches, "the slice's own dispatch plus the two the leaf it came from spent").toBe(3);
    expect(reading.fruitless).toBe(2);
    expect(reading.stop, "two fruitless attempts is the limit, and the third would reach the same answer").toBeDefined();
    expect(reading.stop?.reason).toMatch(/counting the leaf it was split from/i);
  });

  it("stops a slice before its first dispatch when the leaf it came from already failed twice", () => {
    const jobs = [job("j1", "verify-leaf", "failed"), job("j2", "verify-leaf", "failed")];
    const reading = readDispatchRepetition({ jobs, workItemId: "slice-2", closed: false, lineage: ["verify-leaf"] });
    expect(reading.stop).toBeDefined();
  });

  it("leaves a leaf with no lineage exactly as it was", () => {
    const jobs = [job("j1", "some-other-leaf", "failed"), job("j2", "some-other-leaf", "failed")];
    const reading = readDispatchRepetition({ jobs, workItemId: "fresh-leaf", closed: false });
    expect(reading.dispatches).toBe(0);
    expect(reading.stop).toBeUndefined();
  });

  it("does not count a closed leaf's history against its slices", () => {
    // The control for the other direction: a leaf that landed and closed is work done, not work owed, and its slices
    // are new work rather than a repetition of it.
    const jobs = [job("j1", "verify-leaf", "succeeded"), job("j2", "verify-leaf", "succeeded")];
    const reading = readDispatchRepetition({
      jobs,
      workItemId: "slice-1",
      closed: true,
      lineage: ["verify-leaf"],
    });
    expect(reading.stop).toBeUndefined();
    expect(REPETITION_LIMIT).toBe(2);
  });

  it("reads the work item from the durable input, which is what a slice's history is keyed on", () => {
    expect(jobWorkItemId({ input: { context: { workItemId: "abc" } } })).toBe("abc");
    expect(jobWorkItemId({ input: { workItemId: "def" } })).toBe("def");
    expect(jobWorkItemId({ input: {} })).toBeUndefined();
  });
});
