import { describe, expect, it } from "vitest";
import { jobWorkItemId, readDispatchRepetition, REPETITION_LIMIT } from "../../src/application/pm/dispatch-repetition.js";

/**
 * `s21r3`: one leaf, four dispatches — `f3aa586c`, `df505782`, `0c32f31f`, `180b8a66`. The first three succeeded as
 * jobs and the item never left `in_progress`; the plan's real work never started behind it. The lab's own loop stops
 * when the same row fails for the same reason twice; the product had no such rule.
 */
describe("dispatch repetition", () => {
  const job = (id: string, status: string, workItemId: string) => ({
    id,
    status: status as never,
    input: { context: { workItemId } },
  });

  it("reads the work item from the job's durable input", () => {
    expect(jobWorkItemId({ input: { context: { workItemId: "w-1" } } })).toBe("w-1");
    // Old rows carry it at the top level; neither is a reason to lose the linkage.
    expect(jobWorkItemId({ input: { workItemId: "w-2" } })).toBe("w-2");
    expect(jobWorkItemId({ input: {} })).toBeUndefined();
  });

  it("does not stop while a job may still land", () => {
    const reading = readDispatchRepetition({
      jobs: [job("j1", "expired", "w-1"), job("j2", "running", "w-1")],
      workItemId: "w-1",
      closed: false,
    });
    expect(reading.dispatches).toBe(2);
    expect(reading.fruitless).toBe(1);
    expect(reading.stop).toBeUndefined();
  });

  it("stops after the limit, counting a success that left the leaf open as fruitless", () => {
    const reading = readDispatchRepetition({
      jobs: [
        job("f3aa586c", "succeeded", "w-1"),
        job("df505782", "succeeded", "w-1"),
        job("0c32f31f", "succeeded", "w-1"),
      ],
      workItemId: "w-1",
      closed: false,
    });
    expect(reading.dispatches).toBe(3);
    expect(reading.fruitless).toBe(3);
    expect(reading.stop?.reason).toMatch(/dispatched 3 time/);
    expect(reading.stop?.reason).toMatch(/succeeded without closing it/);
    // The sentence has to name the act the operator or the lead can take, not just refuse.
    expect(reading.stop?.reason).toMatch(/blocked with this reason/);
  });

  it("says nothing about a leaf that is already closed", () => {
    const reading = readDispatchRepetition({
      jobs: [job("j1", "succeeded", "w-1"), job("j2", "succeeded", "w-1"), job("j3", "succeeded", "w-1")],
      workItemId: "w-1",
      closed: true,
    });
    expect(reading.fruitless).toBe(0);
    expect(reading.stop).toBeUndefined();
  });

  it("lets an explicit operator retry clear the repetition block (suite 25 s25r43)", () => {
    const jobs = [
      { id: "j1", status: "failed" as const, input: { context: { workItemId: "leaf" } } },
      { id: "j2", status: "failed" as const, input: { context: { workItemId: "leaf" } } },
    ];
    const blocked = readDispatchRepetition({ jobs, workItemId: "leaf", closed: false });
    expect(blocked.stop).toBeDefined();
    const retried = readDispatchRepetition({ jobs, workItemId: "leaf", closed: false, clearedByOperator: true });
    expect(retried.stop).toBeUndefined();
    expect(retried.fruitless).toBe(2);
  });

  it("thresholds at two fruitless dispatches", () => {
    const one = readDispatchRepetition({ jobs: [job("j1", "failed", "w-1")], workItemId: "w-1", closed: false });
    expect(one.stop).toBeUndefined();
    const two = readDispatchRepetition({
      jobs: [job("j1", "failed", "w-1"), job("j2", "expired", "w-1")],
      workItemId: "w-1",
      closed: false,
    });
    expect(two.stop).toBeDefined();
    expect(REPETITION_LIMIT).toBe(2);
  });

  it("does not count provider-unavailable failures as fruitless dispatches (suite 20)", () => {
    const jobs = [job("j1", "failed", "w-1"), job("j2", "failed", "w-1")];
    const provider = readDispatchRepetition({
      jobs,
      workItemId: "w-1",
      closed: false,
      providerFailed: () => true,
    });
    expect(provider.dispatches).toBe(2);
    expect(provider.fruitless).toBe(0);
    expect(provider.stop).toBeUndefined();

    // The control: the same failures without the provider code still stop the leaf.
    expect(readDispatchRepetition({ jobs, workItemId: "w-1", closed: false }).stop).toBeDefined();
  });

  it("ignores jobs that belong to another leaf", () => {
    const reading = readDispatchRepetition({
      jobs: [job("j1", "failed", "w-2"), job("j2", "failed", "w-2")],
      workItemId: "w-1",
      closed: false,
    });
    expect(reading.dispatches).toBe(0);
    expect(reading.stop).toBeUndefined();
  });
});
