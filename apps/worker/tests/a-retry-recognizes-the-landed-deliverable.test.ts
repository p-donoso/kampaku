import { describe, expect, it } from "vitest";
import {
  evaluateWorkerCompletion,
  WORKER_NO_DELIVERABLES_CODE,
} from "../src/tools/mutation-outcome.js";

/**
 * **A retry whose deliverable already landed is not a job that wrote nothing.**
 *
 * Suite 19's `s19m40`: job `180087c2` wrote `packages/orders/test/orders.test.js`, the closure refused it on
 * the plan's wrong test path, and the next dispatch found the file already there and failed
 * `WORKER_NO_DELIVERABLES` — a second failure on a repair that had landed (F-261).
 *
 * Core passes the declared paths that already exist on disk. The worker accepts them as the deliverable and
 * lets the closure decide; it still fails a job whose declared deliverable is absent.
 */
describe("a retry whose deliverable already landed (suite 19 / F-261)", () => {
  it("does not fail a job that wrote nothing because the declared file is already on disk", () => {
    const failure = evaluateWorkerCompletion({
      requiresDeliverables: true,
      failedMutations: 0,
      successfulMutations: 0,
      attemptedMutations: 0,
      policyRefusals: [],
      declaredDeliverables: ["packages/orders/test/OrderBook.test.js"],
    });
    expect(failure).toBeUndefined();
  });

  it("still fails when no declared deliverable exists", () => {
    const failure = evaluateWorkerCompletion({
      requiresDeliverables: true,
      failedMutations: 0,
      successfulMutations: 0,
      attemptedMutations: 0,
      policyRefusals: [],
      declaredDeliverables: [],
    });
    expect(failure?.code).toBe(WORKER_NO_DELIVERABLES_CODE);
  });

  it("keeps a read-only job out of the rule", () => {
    expect(
      evaluateWorkerCompletion({
        requiresDeliverables: false,
        failedMutations: 0,
        successfulMutations: 0,
        attemptedMutations: 0,
        policyRefusals: [],
        declaredDeliverables: [],
      }),
    ).toBeUndefined();
  });
});
