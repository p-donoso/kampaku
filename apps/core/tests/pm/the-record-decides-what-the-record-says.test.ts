import { describe, expect, it } from "vitest";
import { reportQuoteObservations } from "../../src/application/pm/report-quote.js";

/**
 * **Two claims about the record are answered by the record (BOARD F-203).**
 *
 * Suite 21's `s21r10` and `s21r11`. Every read-only leaf closes with the same two criteria:
 *
 *     ac-4  The completion report states that no file in the checkout was created, modified or deleted by this job.
 *     ac-5  No check other than the repository's declared `npm test` is claimed as evidence.
 *
 * Neither was recognised as a report-quote claim, so both became required questions to the emperor on a leaf whose job
 * had **succeeded** — and the loop's automatic answer was the recommended one, *"Rejected — the criterion is not met"*,
 * which re-dispatched work that was already done. The facts they ask about are `filesChanged: []` and
 * `checkResults: {test: true}`, both written by the worker and both sitting in the journal.
 */
describe("the platform decides what its own record says", () => {
  const criteria = [
    {
      id: "ac-4",
      text: "The completion report states that no file in the checkout was created, modified or deleted by this job.",
    },
    {
      id: "ac-5",
      text: "No check other than the repository's declared `npm test` is claimed as evidence.",
    },
  ];

  const record = {
    reportText:
      "Combined-duration parse defect — reproduction (read-only measurement).\n\n" +
      "No file in the checkout was created, modified or deleted by this job.\n\n" +
      "# tests 6\n# pass 6\n# fail 0\n",
    checks: { test: true },
    outputs: ["TAP version 13\n# tests 6\n# pass 6\n# fail 0"],
    commands: ["npm run test"],
    changedPaths: [] as string[],
    reference: "journal-1",
    observedAt: "2026-12-08T21:00:00.000Z",
  };

  it("proves the unchanged-checkout criterion from an empty change list and a report that says so", () => {
    const proved = reportQuoteObservations(criteria, record).map((observation) => observation.criterionId);
    expect(proved).toContain("ac-4");
  });

  it("proves the sole-check criterion from one recorded check", () => {
    const proved = reportQuoteObservations(criteria, record).map((observation) => observation.criterionId);
    expect(proved).toContain("ac-5");
    expect(reportQuoteObservations(criteria, record).find((o) => o.criterionId === "ac-5")?.output).toMatch(
      /exactly one check/i,
    );
  });

  it("refuses to prove a checkout unchanged when the record lists a changed path", () => {
    const proved = reportQuoteObservations(criteria, { ...record, changedPaths: ["src/duration.js"] }).map(
      (observation) => observation.criterionId,
    );
    expect(proved).not.toContain("ac-4");
  });

  it("refuses to prove it when the report never states it", () => {
    const silent = { ...record, reportText: "cmd: npm test\n\n# tests 6\n# pass 6\n" };
    expect(reportQuoteObservations(criteria, silent).map((o) => o.criterionId)).not.toContain("ac-4");
  });

  it("refuses to prove a sole check when two checks are on record", () => {
    const two = { ...record, checks: { test: true, lint: true }, commands: ["npm run test", "npm run lint"] };
    expect(reportQuoteObservations(criteria, two).map((o) => o.criterionId)).not.toContain("ac-5");
  });

  it("refuses to prove a sole check when the recorded check failed", () => {
    const red = { ...record, checks: { test: false }, outputs: ["not ok 3 - reads compound durations"] };
    expect(reportQuoteObservations(criteria, red).map((o) => o.criterionId)).not.toContain("ac-5");
  });

  it("does not read a different criterion as either claim", () => {
    const unrelated = [
      { id: "ac-1", text: "The completion report quotes the verbatim `npm test` tail with its exit code." },
      { id: "ac-2", text: "The fix is minimal and the report explains why the change is right." },
    ];
    expect(reportQuoteObservations(unrelated, record).map((o) => o.criterionId)).not.toContain("ac-2");
  });
});

/**
 * **"Only these paths changed" is the record again, read in the other direction (BOARD F-215).**
 *
 * Measured on suite 21's `s21r13`: every repair leaf closes with *"No file other than `test/duration.test.js` is added,
 * edited or deleted by this item"*, and no prover recognised the shape — "no file **other than** X" is not "no file
 * changed" — so it became a required question to the emperor on a job that had done exactly what it was asked.
 */
describe("a criterion that permits only named paths", () => {
  const criterion = [
    {
      id: "ac-2",
      text: "No file other than `test/duration.test.js` is added, edited or deleted by this item; `src/duration.js` and `package.json` are untouched.",
    },
  ];

  const record = {
    reportText: "Appended three cases to test/duration.test.js and ran the declared check.",
    checks: { test: false },
    outputs: ["not ok 5 - reads compact hours and minutes"],
    commands: ["npm run test"],
    reference: "journal-1",
    observedAt: "2026-12-09T02:10:00.000Z",
  };

  it("proves it when every changed path is one the criterion names", () => {
    expect(
      reportQuoteObservations(criterion, { ...record, changedPaths: ["test/duration.test.js"] }).map((o) => o.criterionId),
    ).toContain("ac-2");
  });

  it("proves it when the job changed nothing at all", () => {
    expect(reportQuoteObservations(criterion, { ...record, changedPaths: [] }).map((o) => o.criterionId)).toContain("ac-2");
  });

  it("refuses it when the job touched a path the criterion did not permit", () => {
    expect(
      reportQuoteObservations(criterion, { ...record, changedPaths: ["test/duration.test.js", "src/duration.js"] }).map(
        (o) => o.criterionId,
      ),
    ).not.toContain("ac-2");
  });

  it("does not read a criterion with no named path that way", () => {
    expect(
      reportQuoteObservations(
        [{ id: "ac-9", text: "The change is minimal and directly addresses the observation." }],
        { ...record, changedPaths: ["test/duration.test.js"] },
      ),
    ).toEqual([]);
  });
});
