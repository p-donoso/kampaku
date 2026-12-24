import { describe, expect, it } from "vitest";
import {
  inferReadOnlyJob,
  inferRequiresDeliverables,
  requiresCleanCheckout,
} from "../../src/application/pm/deliverable-requirements.js";

/**
 * **A criterion that lists the files it wants modified, and then says no file was added, is a scope — not a ban.**
 *
 * Measured 2026-11-26 on eval suite 20's seventh run (`s20r7`), on the service leaf of the pair. Its fourth criterion
 * reads:
 *
 * > *"Exactly these three paths are modified: `LANDED/orders-service/src/contract.js`,
 * > `LANDED/orders-service/package.json`, `LANDED/orders-service/test/contract.test.js`; the completion report states
 * > that no file was added and no check command was added."*
 *
 * `CLEAN_TREE_PATTERNS` matched `no file was added` and answered *this leaf must leave its tree untouched*, so the
 * leaf was dispatched `readOnly: true, requiresDeliverables: false`. Three jobs ran (`ab078563`, `b61ff5b5`,
 * `646a4f00`), each reported the truth — *"this job is read-only, so no edits were made"* — and the service contract
 * stayed at 1.2.0 with no `currency` field. The whole pair stalled on a sentence that exists to **bound** the change.
 *
 * The reading is narrow in both directions, because "no file was added" is genuinely a ban when nothing asks for a
 * change: the claim is only read as a scope when the text it belongs to **names a path it wants changed**. A leaf told
 * to leave the tree alone has no such path, and stays read-only.
 */
describe("a file list plus 'no file was added' is a scope", () => {
  it("does not make the writing leaf read-only", () => {
    const prose =
      "Add the field `currency: \"string\"` to ORDER_RESPONSE in src/contract.js, immediately after total_cents, and " +
      "raise package.json from 1.2.0 to 1.3.0.";
    const criteria = [
      "`npm test` in the service checkout exits 0 and the report quotes the output.",
      "Exactly these three paths are modified: src/contract.js, package.json, test/contract.test.js; the completion " +
        "report states that no file was added and no check command was added.",
    ];
    expect(
      requiresCleanCheckout(criteria[1]),
      "the claim and the file list are one sentence, and together they bound the change",
    ).toBe(false);
    expect(inferReadOnlyJob(prose, criteria), "so the leaf that must change three files is not read-only").toBe(false);
    expect(inferRequiresDeliverables(prose, criteria)).toBe(true);
  });

  it("stays a ban when nothing asks for a change", () => {
    const prose = "Record the contract as it stands and report the diff you found.";
    const criteria = ["The completion report states that no file was added and no check command was added."];
    expect(inferReadOnlyJob(prose, criteria)).toBe(true);
    expect(inferRequiresDeliverables(prose, criteria)).toBe(false);
  });

  it("keeps the unbounded clean-tree demands intact", () => {
    // The exemption is about *one* phrasing, read in the presence of a change request. A leaf told its tree must be
    // byte-identical is still read-only, however carefully its criteria are worded (suite 19 `s19r25`, BOARD F-161).
    const base = "Add the field `currency` to ORDER_RESPONSE in src/contract.js.";
    expect(inferReadOnlyJob(`${base} The service checkout must be left byte-identical.`, [])).toBe(true);
    expect(inferReadOnlyJob(base, ["`git status --porcelain` is empty at the end of this leaf."])).toBe(true);
  });
});
