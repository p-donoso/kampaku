import { describe, expect, it } from "vitest";
import { shouldBlockDishonestSuccess } from "../../src/application/pm/done-honesty.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";

/**
 * **A job cannot block its own leaf by recording a failure about a file nobody asked it for.**
 *
 * Measured 2026-11-26 on eval suite 20's fifth live run (`s20r5`). The client leaf `wi-client-consume-currency`
 * landed exactly what it owed — `src/render.js` renders `currency`, `test/render.test.js` asserts the rendered
 * line and its type, `package.json` carries the pin — and its declared check `npm test` passed 2/2. Its job also
 * handed in a fifth record:
 *
 * ```text
 * artifact | test/zz-probe.test.js | passed: false | criterionId: artifact:test/zz-probe.test.js
 * ```
 *
 * `test/zz-probe.test.js` is not a file in that checkout, no criterion names it, and nothing in the work order
 * mentions it: the agent probed the shared pin with a scratch test and the write boundary refused it, so the file
 * was never created. The closure gate read the record as *"a check that failed is a failure"*, refused the leaf
 * `evidence_failed`, and the only clearing surface the refusal named was `retry` — which spends a job, and whose
 * seat then tries to make the pin resolve by writing `node_modules/@acme/orders-service`, refused four times over.
 * The leaf whose work was done could never close, and the project reported the landed client as **stale**: the
 * exact inverse of the failure this platform exists to catch.
 *
 * The rule is the same one that already governs this file's other exemptions — **judge the leaf on what it owed**.
 * A `behavior`/check record that went red still blocks, because a check is the leaf's own obligation; an
 * `artifact` record that went red blocks when the item names that path, because then the leaf really is missing
 * something it promised. What it cannot do is block on a path the item never named.
 */
const landed = (extra: unknown[] = []) => ({
  checkResults: { test: true },
  evidence: [
    {
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject: "test",
      passed: true,
      verified: true,
      reference: "npm run test",
      observedAt: "2026-11-26T02:13:32.671Z",
      criterionId: "check:test",
      sourceTool: "run_check",
    },
    {
      subjectType: "artifact",
      format: "other",
      verificationMethod: "file-inspection",
      subject: "src/render.js",
      passed: true,
      verified: true,
      reference: "src/render.js",
      observedAt: "2026-11-26T02:13:32.671Z",
      criterionId: "artifact:src/render.js",
      sourceTool: "verify_file",
    },
    {
      subjectType: "artifact",
      format: "other",
      verificationMethod: "file-inspection",
      subject: "test/render.test.js",
      passed: true,
      verified: true,
      reference: "test/render.test.js",
      observedAt: "2026-11-26T02:13:32.671Z",
      criterionId: "artifact:test/render.test.js",
      sourceTool: "verify_file",
    },
    ...extra,
  ],
});

const bareItem = (overrides: Partial<WorkItemRecord> = {}): WorkItemRecord => ({
  id: "d73501f4-27da-4728-8bbe-c9fcf58dd823",
  projectId: "p1",
  title: "wi-client-consume-currency",
  description: "Consume the new currency field in orders-client. Modify exactly three files.",
  status: "in_progress",
  priority: 0,
  sortOrder: 0,
  // One criterion, and the check its own sentence names: the coverage gate is not the subject of this lock, and the
  // real item's other criteria were settled by the operator's manual decisions.
  acceptanceCriteria: ["`npm test` exits 0 in the client checkout."],
  dependsOn: [],
  createdAt: "",
  updatedAt: "",
  ...overrides,
});

const job = (output: Record<string, unknown>) => ({
  jobId: "a439f201-dade-4396-800f-1fcd84f5f31e",
  leaseId: "l1",
  status: "succeeded" as const,
  output,
  finishedAt: "2026-11-26T02:13:32.671Z",
});

const phantom = {
  subjectType: "artifact",
  format: "other",
  verificationMethod: "file-inspection",
  subject: "test/zz-probe.test.js",
  passed: false,
  verified: true,
  reference: "test/zz-probe.test.js",
  observedAt: "2026-11-26T02:13:32.671Z",
  criterionId: "artifact:test/zz-probe.test.js",
  sourceTool: "verify_file",
};

describe("a phantom artifact does not block the leaf that owes no such file", () => {
  it("closes the s20r5 leaf: check green, its three files present, one scratch path red", () => {
    const result = shouldBlockDishonestSuccess(bareItem(), job(landed([phantom])), [], undefined, {
      requiredChecks: ["test"],
    });
    expect(result.block, "nothing the leaf promised is red").toBe(false);
  });

  it("still blocks when the item names the path the record says is missing", () => {
    const result = shouldBlockDishonestSuccess(
      bareItem({
        acceptanceCriteria: [
          "`npm test` exits 0 in the client checkout.",
          "test/zz-probe.test.js exists in the checkout.",
        ],
      }),
      job(landed([phantom])),
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(result.block, "the leaf promised that path, so its absence is a real failure").toBe(true);
    if (result.block) expect(result.code).toBe("evidence_failed");
  });

  it("closes it when the description names the path only to void the report that cited it", () => {
    const result = shouldBlockDishonestSuccess(
      bareItem({
        // Verbatim in substance from the real leaf `d73501f4`, whose lead corrected the evidence contract after the
        // phantom appeared. The path is here to be **refused**, and a reading that asks "is it mentioned" keeps the leaf
        // blocked forever over a file the item explicitly forbids.
        description:
          "Client consumes the `currency` field and pins @acme/orders-service 1.3.0. The change is confined to " +
          "exactly three files: package.json, src/render.js and test/render.test.js. Any earlier report that cited " +
          "test/zz-probe.test.js is void: a listing of orders-client/test/ returns only test/render.test.js. No report " +
          "for this leaf may cite a file that is not on disk, and no test file may be created to hold evidence.",
      }),
      job(landed([phantom])),
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(result.block, "the item forbids that file; the record naming it is not its failure").toBe(false);
  });

  it("blocks when the description says the leaf must produce the path", () => {
    const result = shouldBlockDishonestSuccess(
      bareItem({
        description:
          "Client consumes the `currency` field. Create test/zz-probe.test.js to probe the pinned contract, then " +
          "report its output.",
      }),
      job(landed([phantom])),
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(result.block, "that file was this leaf's job, so its absence is a real failure").toBe(true);
    if (result.block) expect(result.code).toBe("evidence_failed");
  });

  it("still blocks on a red check, which is the leaf's own obligation whatever it names", () => {
    const redCheck = {
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject: "test",
      passed: false,
      verified: true,
      reference: "npm run test",
      observedAt: "2026-11-26T02:13:32.671Z",
      criterionId: "check:test",
      sourceTool: "run_check",
    };
    const result = shouldBlockDishonestSuccess(
      bareItem(),
      job({ ...landed(), evidence: [redCheck] }),
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(result.block).toBe(true);
    if (result.block) expect(result.code).toBe("evidence_failed");
  });
});
