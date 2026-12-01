import { describe, expect, it } from "vitest";
import { inferReadOnlyJob, inferRequiresDeliverables } from "../../src/application/pm/deliverable-requirements.js";
import { resolveJobWritingPolicy } from "../../src/planner/create-goal.js";

/**
 * **A leaf whose artifact is a knowledge page owes no file in a checkout.**
 *
 * Measured 2026-11-26 on eval suite 20's fourth live run (`s20r4`), on the third leaf of a two-repository change:
 *
 * > *"Publish the change in the wiki once, and only once, both `npm test` runs are green. Wiki page
 * > `contract-versioning-decision` is revised and stays canonical…"*
 *
 * with criteria that quote `propose_wiki_edit` and the text of the pages. That leaf was dispatched with
 * `requiresDeliverables: true` and no `readOnly`, into a checkout where it owned nothing — both checkouts' `src/`
 * and `test/` were frozen — so its two jobs (`d9d2cf51`, `85c418f6`) each tried to write a `wiki/` directory into
 * the service tree and was refused by the boundary, twice:
 *
 * ```text
 * This job may not add a new top-level entry "wiki" to this checkout: the work item names no such path.
 * ```
 *
 * Both refusals were correct and both were the platform's fault: the leaf is **published**, not written, and a job
 * required to produce a file it is forbidden to write can only fail. The same class as the audit gate's
 * `phaseGateOwesNoFiles` — the artifact lives in the platform's record, not in somebody's tree.
 *
 * The reading is deliberately narrow: it applies only when the leaf names the knowledge publication **and** asks
 * for no path in its own text. A leaf that publishes *and* edits a file still owes that file, and still writes.
 */
describe("a knowledge-publication leaf owes no file in the checkout", () => {
  const publication =
    "Publish the change in the wiki once, and only once, both npm test runs are green. Wiki page " +
    "`contract-versioning-decision` is revised and stays canonical: it must state the additive-field rule " +
    "generally and record the landed versions.";
  const criteria = [
    "The completion report quotes the proposed revision text submitted via propose_wiki_edit for both pages.",
    "The proposed versioning page states the general additive-field rule and the landed versions.",
  ];

  it("is dispatched read-only, and not failed for writing nothing", () => {
    const policy = resolveJobWritingPolicy({ prose: publication, criteria });
    expect(policy.readOnly, "the page is published through a tool, not written into a tree").toBe(true);
    expect(policy.requiresDeliverables, "and so it cannot be failed for landing no file").toBe(false);
  });

  it("still owes a file when it also edits one", () => {
    const withEdit =
      `${publication} Also append the new field to src/contract.js and extend test/contract.test.js.`;
    const policy = resolveJobWritingPolicy({ prose: withEdit, criteria });
    expect(policy.readOnly).toBe(false);
    expect(policy.requiresDeliverables).toBe(true);
  });

  it("leaves an ordinary implementation leaf alone", () => {
    const implementation =
      "Add one field to the shared contract: `currency`, appended to ORDER_RESPONSE in src/contract.js. " +
      "Then update test/contract.test.js so its key-order assertion includes the new field.";
    expect(inferReadOnlyJob(implementation, [])).toBe(false);
    expect(inferRequiresDeliverables(implementation, [])).toBe(true);
  });

  it("does not exempt a leaf that merely mentions the wiki while asking for code", () => {
    const codeWithMention =
      "Implement byStatus in src/report.js and mention the change on the wiki page afterwards.";
    const policy = resolveJobWritingPolicy({ prose: codeWithMention, criteria: [] });
    expect(policy.readOnly).toBe(false);
    expect(policy.requiresDeliverables).toBe(true);
  });
});
