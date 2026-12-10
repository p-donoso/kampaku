import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  inferReadOnlyJob,
  inferRequiresDeliverables,
  isEvidenceOnlyObjective,
} from "../../src/application/pm/deliverable-requirements.js";

describe("inferRequiresDeliverables", () => {
  it("defaults to requiring deliverables for coding tasks", () => {
    expect(inferRequiresDeliverables("Implement core API endpoints")).toBe(true);
    expect(inferRequiresDeliverables("Documentar API")).toBe(true);
  });

  it("allows explicit read-only objectives", () => {
    expect(inferRequiresDeliverables("Review only: summarize current API routes")).toBe(false);
    expect(inferRequiresDeliverables("Investigate only why build fails")).toBe(false);
  });

  it("allows a verification task that explicitly writes no files", () => {
    expect(
      inferRequiresDeliverables(
        "Boundary verification and full-workspace test gate, writing no files. Run npm test --workspaces.",
      ),
    ).toBe(false);
  });

  /**
   * The hyphen, measured — suite 19 run `s19r16`.
   *
   * A verification slice opened `VERIFICATION-ONLY slice` and said in the same paragraph `writes no file at all`.
   * Neither frame matched (`verification only` wanted a space; `write no files` wanted the singular verb), so the
   * leaf read as a writing leaf. A writing leaf is then refused for landing no file, so the plan's own lead amended
   * the leaf to write `docs/evidence/…` inside the checkout it exists to prove untouched — one missed hyphen, one
   * new top-level entry in a legacy tree.
   */
  it("recognises the hyphenated and third-person forms a plan actually writes", () => {
    const measured = [
      'VERIFICATION-ONLY slice, amended after blocker 1e6fcf94 (reason: the platform rejects a job that writes nothing). Current state of D1, verified by reading the checkout. Do NOT edit, reformat, refactor, or rewrite src/ledger/parse.py.',
      "This leaf is a VERIFICATION-ONLY pass over the checkout and writes no file at all inside it.",
      "Read-only inspection of the tree; it writes no file.",
    ];
    for (const objective of measured) {
      expect(inferRequiresDeliverables(objective), objective).toBe(false);
      expect(inferReadOnlyJob(objective), objective).toBe(true);
    }
    // The control: a leaf that edits a file is still a writing leaf, whatever else it says.
    expect(
      inferRequiresDeliverables("Fix defect D1 in src/ledger/parse.py so the parse check passes."),
    ).toBe(true);
  });

  it("reads a leaf titled as an action as a writing leaf, whatever its evidence criteria say", () => {
    // `s21r16`: both leaves were dispatched read-only because their criteria quote checks and bans. The test
    // leaf's only deliverable was an edit to an existing test file, and the chalk leaf's was an edit to an
    // existing CLI file; the leading verb states the intent before any evidence prose.
    const testLeaf = [
      "Add parser regression tests for compact durations",
      "Quote the verbatim npm test output and exit code in the completion report.",
      "No file other than test/duration.test.js is written, and no dependency is added.",
    ].join("\n");
    expect(inferRequiresDeliverables(testLeaf)).toBe(true);
    expect(inferReadOnlyJob(testLeaf)).toBe(false);

    const chalkLeaf = [
      "Upgrade chalk to the latest published major and adapt src/cli.js without leaving CommonJS",
      "Quote the installed package's type and exports fields in the completion report.",
      "package.json still declares \"type\": \"commonjs\".",
    ].join("\n");
    expect(inferReadOnlyJob(chalkLeaf)).toBe(false);

    // The control: the reproduction leaf stays read-only; its title is not an action on the tree.
    const reproduction = [
      "Reproduce the 1h30m compound-duration defect on the unmodified checkout (read-only)",
      "The completion report quotes the verbatim npm test output and exit code.",
    ].join("\n");
    expect(inferReadOnlyJob(reproduction)).toBe(true);
  });

  it("reads a sibling-scoped clean claim as a licence for the objective's file", () => {
    // Suite 22 `s22r7`: the README documentation leaf was read-only because its criterion *"No file under src/
    // or test/ is modified"* was judged alone; read with the objective, the claim is a licence for README.md.
    const objective = [
      "Document the duration output format in README.md",
      "Extend README.md (only this file is written; no source or test file changes) with the output examples.",
      "This leaf is the last and changes nothing executable.",
    ].join("\n\n");
    const criteria = [
      "README.md contains a section documenting 2h, 2h 15m, 45m and 0s.",
      "No file under src/ or test/ is modified by this leaf.",
    ];
    expect(inferRequiresDeliverables(objective, criteria)).toBe(true);
    expect(inferReadOnlyJob(objective, criteria)).toBe(false);
  });

  it("reads numeric plan labels and their write verbs as writing leaves", () => {
    // Suite 22 `s22r6`: *"1.1 Rewrite totalLine …"*, *"1.2 Extend test/report.test.js …"* and
    // *"1.3 Document …"* were each read as observation because the first token was a numeric label.
    expect(inferReadOnlyJob("1.1 Rewrite totalLine in src/report.js to emit non-zero units", [])).toBe(false);
    expect(inferReadOnlyJob("1.2 Extend test/report.test.js with the boundary matrix", [])).toBe(false);
    expect(inferReadOnlyJob("1.3 Document the duration contract in README.md", [])).toBe(false);
    // The control: a labeled observation still writes nothing.
    expect(inferReadOnlyJob("1.4 Review the registry metadata and report the versions", [])).toBe(true);
  });

  it("reads a plan label in front of the verb as a writing leaf", () => {
    // Suite 22 `s22r3`: *"L5 — Apply or revert the dotenv upgrade"* was dispatched read-only although its
    // description ordered install_dependencies; the first token was the plan's label, not the verb.
    const objective = [
      "L5 — Apply or revert the dotenv upgrade and prove the declared check green",
      "Upgrade leaf: call install_dependencies targeting the dotenv version from the registry, then read both files back.",
      "Never leave the checkout failing the declared check, touch no file under test/, and issue no package-manager command.",
    ].join("\n");
    expect(inferReadOnlyJob(objective, [])).toBe(false);
    expect(
      inferReadOnlyJob(
        "Phase B — Review the registry metadata and report the version",
        ["The completion report quotes the registry payload."],
      ),
    ).toBe(true);
  });

  it("reads 'change no file other than X' as a scope, not a writing ban", () => {
    // Suite 22 `s22r5` beat 1: the leaf *"Characterize totalLine ..."* was dispatched read-only, although it
    // ordered six new assertions in test/report.test.js, because its sentence *"Change no file other than
    // test/report.test.js"* was read as a ban. The verb-first scope is the licence for that one path.
    const objective = [
      "Characterize totalLine for the compound and boundary cases",
      "Extend test/report.test.js with the built-in runner and add six assertions to that same file.",
      "Change no file other than test/report.test.js: the formatter, the CLI and the manifest must stay byte-identical.",
      "This leaf records an existing contract; it does not re-implement the formatter.",
    ].join("\n\n");
    expect(inferReadOnlyJob(objective, [])).toBe(false);
  });

  it("reads an explicit create-file instruction as a deliverable, even when the title is a noun phrase", () => {    const root = mkdtempSync(join(tmpdir(), "kampaku-create-file-scope-"));
    try {
      // Suite 22 `s22r2`: the leaf's own prose ordered one new file, but the title is a noun phrase and its
      // criteria quote the check, so the read-only reading won and the job could not write the file.
      const objective = [
        "Goal: prove the CLI's user-visible total line from inside the test suite, by spawning the Node entry point.",
        "Create exactly one new file: test/cli.test.js. Do not modify any other file (especially not package.json).",
        "No dependency may be added — use only Node built-ins.",
      ].join("\n");
      const criteria = [
        "`npm test` exits 0 in the checkout with the new file included by the existing `node --test` script.",
        "The completion report quotes the verbatim `npm test` summary line and exit code.",
      ];
      expect(inferReadOnlyJob(objective, criteria, [], root)).toBe(false);
      // The control: the same prose on a leaf that only observes stays read-only.
      expect(
        inferReadOnlyJob(
          "Goal: report the current CLI output. Create nothing: this leaf is read-only and writes no file.",
          ["The completion report quotes the verbatim npm test output."],
          [],
          root,
        ),
      ).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("treats a file-fact criterion the checkout does not satisfy as a writing leaf", () => {
    // Suite 08 `s08r28`: Leaf A's title was a noun phrase and its criteria were file facts, so the plan marked it
    // read-only; two dispatches were refused their first write and the checkout stayed byte-identical.
    const root = mkdtempSync(join(tmpdir(), "kampaku-file-fact-"));
    try {
      mkdirSync(join(root, "src", "textstats"), { recursive: true });
      mkdirSync(join(root, "tests"), { recursive: true });
      const words = join(root, "src", "textstats", "words.py");
      const tests = join(root, "tests", "test_words.py");
      writeFileSync(words, "def count_words(text):\n    return len(text.split())\n");
      writeFileSync(tests, "class WordsTest:\n    pass\n");

      const objective = [
        "Leaf A — word_frequencies frequency core",
        "",
        "Prove the frequency primitive in the checkout and report the test evidence.",
      ].join("\n");
      const criteria = [
        "`make check` exits 0 and its output lists the new test cases defined in tests/test_words.py.",
        "As a file fact, src/textstats/words.py defines a function named word_frequencies whose docstring states the ordering.",
        "As a file fact, tests/test_words.py contains assertions for the tie-break ordering.",
        "The completion report quotes the verbatim output of `make check` together with its exit code.",
      ];

      expect(inferReadOnlyJob(objective, criteria, [], root)).toBe(false);
      expect(inferRequiresDeliverables(objective, criteria, [], root)).toBe(true);

      // The control: once the symbol is there, the same leaf has nothing to write and stays read-only.
      writeFileSync(words, "def count_words(text):\n    return len(text.split())\n\ndef word_frequencies(text):\n    return []\n");
      expect(inferReadOnlyJob(objective, criteria, [], root)).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("allows an independent verification task that makes no source edits", () => {    expect(
      inferRequiresDeliverables(
        "Independent verification only — make NO source edits. Run the declared checks and report evidence.",
      ),
    ).toBe(false);
  });

  /**
   * The other half of the same reading, and the one that was missing on suite 19 `s19r6` (BOARD F-093).
   *
   * An exemption from the deliverables rule is not a constraint: the evidence-only audit job was let through
   * the gate and then succeeded by writing an unrequested report into the checkout. The two answers come from
   * one pattern so they cannot disagree — a job exempted from writing is exactly the job refused at the boundary.
   */
  it("marks the same objectives read-only for the write boundary, and nothing else", () => {
    const measured = [
      "Boundary verification and full-workspace test gate, writing no files. Run npm test --workspaces.",
      "Independent verification only — make NO source edits. Run the declared checks and report evidence.",
      "Review only: summarize current API routes",
      "Evidence-only audit of the order contract",
    ];
    for (const objective of measured) {
      expect(inferReadOnlyJob(objective), objective).toBe(true);
      expect(isEvidenceOnlyObjective(objective), objective).toBe(true);
      expect(inferRequiresDeliverables(objective), objective).toBe(false);
    }

    // The control: a repair objective is a writing job, however much verification it mentions.
    for (const objective of [
      "Bring the checkout to a working state: fix the smallest set of things needed.",
      "Add a small feature to the orders package and include the checks you will use.",
      "Fix total([]) to return 0 and verify with ./run-tests.sh",
    ]) {
      expect(inferReadOnlyJob(objective), objective).toBe(false);
      expect(inferRequiresDeliverables(objective), objective).toBe(true);
    }
  });
});

/**
 * **A leaf that asks for proof of the state as it stands owes no file.**
 *
 * Measured 2026-11-09 on suite 19 run `s19r17`. Scenario M's contract-safety leaf is titled *"Prove the @mono/contract
 * surface is unchanged"*; its criteria are that `npm test --workspaces` exits 0 and that `packages/contract/package.json`
 * exists — nothing is written by the job and nothing should be. It was failed `WORKER_NO_DELIVERABLES` twice (jobs
 * `b87f9315`, `2ccd8a2b`), and the legacy side's L5 three times for the same reason, each failure costing a job and
 * leaving a leaf that had done what was asked unclosable.
 *
 * The control is the sentence that must keep writing: a leaf whose work is a change *and* a proof contains the change
 * verb, so it writes.
 */
describe("proof of the state as it stands (suite 19 / s19r17)", () => {
  it("exempts a leaf that only proves the state, prohibition and all", () => {
    // The specimen verbatim: the slice's own text, whose only change verb sits inside `Do not edit`.
    const observation =
      'Split from overweight leaf "Prove the @mono/contract surface is unchanged". Touch only: ' +
      "packages/contract/package.json, packages/orders/package.json. Do not edit sibling slice files. The checks " +
      "this slice must pass are the ones its acceptance criteria name.";
    expect(isEvidenceOnlyObjective(observation), "a proof verb and no unnegated change verb").toBe(true);
    expect(inferReadOnlyJob(observation)).toBe(true);
  });

  it("reads a prohibition as a prohibition, not as a request", () => {
    expect(inferRequiresDeliverables("Verify the published schema; do not modify it.")).toBe(false);
    expect(inferRequiresDeliverables("Verify the published schema and modify it.")).toBe(true);
  });

  it("keeps requiring a file when the leaf also asks for a change", () => {
    expect(
      inferRequiresDeliverables(
        "Implement `byStatus` in packages/orders/src/index.js and prove the contract is unchanged.",
      ),
      "`implement` decides it",
    ).toBe(true);
  });

  it("keeps requiring a file for a sentence that names no proof at all", () => {
    expect(inferRequiresDeliverables("The latency dashboard."), "silence is not an exemption").toBe(true);
  });
});
