import { describe, expect, it } from "vitest";
import { buildCompletionMessages } from "../../src/application/pm/completion-summary.js";
import type { JobResultRecord } from "../../src/persistence/store.js";

/**
 * **A completion report names the check by the command the criterion and the job used, not only its neutral key.**
 *
 * Measured 2026-12-11 on suite 11's `s11r20`: criterion ac-3 said `` `make check` exits code 0 `` while the
 * report's Checks/Evidence sections said only `test`, the job's differently-named script, so the operator could
 * not tell whether `test` was `make check` (BOARD F-250 follow-up).
 */
describe("the completion report names the declared check", () => {
  const workItem = {
    title: "Count characters",
    acceptanceCriteria: ["`make check` exits code 0."],
  };
  const result = (evidence: unknown[]): JobResultRecord => ({
    jobId: "job-1",
    leaseId: "lease-1",
    status: "succeeded",
    output: {
      summary: "done",
      checkResults: { test: true },
      filesChanged: ["src/words.py"],
      evidence,
    },
    finishedAt: "2026-12-11T01:18:54.561Z",
  });

  it("renders `test (make check)` when the evidence record carries the command", () => {
    const messages = buildCompletionMessages(
      workItem,
      result([
        {
          subjectType: "behavior",
          subject: "test",
          reference: "make check",
          passed: true,
          verified: true,
          observedAt: "2026-12-11T01:18:54.560Z",
          sourceTool: "run_check",
        },
      ]),
    );
    expect(messages.journalBody).toContain("- test (make check): pass");
    expect(messages.journalBody).toContain("behavior: test (make check) — pass");
  });

  it("keeps the bare script name when no evidence record names the command", () => {
    const messages = buildCompletionMessages(workItem, result([]));
    expect(messages.journalBody).toContain("- test: pass");
  });
});
