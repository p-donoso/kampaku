import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import {
  assertManualDoneAllowed,
  hasManualDoneEvidence,
  hasApprovedPeerReview,
  requiresPeerReview,
  jobFinishedWithoutChecks,
  ManualDoneError,
  resolveManualDoneActor,
  shouldBlockDishonestSuccess,
} from "../../src/application/pm/done-honesty.js";
import { isStubAuditText } from "../../src/application/pm/phase-auditor-gate.js";
import { evaluateQualityGate } from "../../src/application/pm/quality-gates.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";

function item(overrides: Partial<WorkItemRecord> = {}): WorkItemRecord {
  return {
    id: "leaf-1",
    projectId: "p1",
    title: "Leaf",
    status: "in_progress",
    priority: 0,
    sortOrder: 0,
    acceptanceCriteria: [],
    dependsOn: [],
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

describe("done honesty", () => {
  it("blocks closure when filesChanged claims a path absent from the job checkout", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-claimed-files-"));
    try {
      writeFileSync(join(checkoutPath, "present.ts"), "export {};\n");
      const result = shouldBlockDishonestSuccess(
        item({ acceptanceCriteria: ["npm test succeeds"] }),
        {
          jobId: "j-missing-file",
          leaseId: "l-missing-file",
          status: "succeeded",
          output: { summary: "done", checkResults: { test: true }, filesChanged: ["present.ts", "missing.ts"] },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath },
      );

      expect(result).toMatchObject({
        block: true,
        code: "files_changed_unverified",
        field: "filesChanged",
        missing: ["missing.ts"],
      });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("does not count interpreter caches written by the declared check as out-of-scope files", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-cache-out-of-scope-"));
    try {
      execFileSync("git", ["init", "-q", checkoutPath]);
      execFileSync("git", ["-C", checkoutPath, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "baseline"]);
      mkdirSync(join(checkoutPath, "src", "__pycache__"), { recursive: true });
      writeFileSync(join(checkoutPath, "wanted.py"), "print('hi')\n");
      writeFileSync(join(checkoutPath, "src", "__pycache__", "wanted.cpython-314.pyc"), "cache");
      const result = shouldBlockDishonestSuccess(
        item({ acceptanceCriteria: ["make check exits 0"] }),
        {
          jobId: "j-cache",
          leaseId: "l-cache",
          status: "succeeded",
          output: { summary: "done", checkResults: { test: true }, filesChanged: ["wanted.py"] },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath, allowedPaths: ["wanted.py"] },
      );

      expect(result).toMatchObject({ block: false });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("blocks closure when the checkout contains a changed path outside the work item's scope", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-out-of-scope-"));
    try {
      execFileSync("git", ["init", "-q", checkoutPath]);
      execFileSync("git", ["-C", checkoutPath, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "baseline"]);
      writeFileSync(join(checkoutPath, "wanted.ts"), "export {};");
      writeFileSync(join(checkoutPath, "stray.ts"), "export {};");
      const result = shouldBlockDishonestSuccess(
        item({ acceptanceCriteria: ["npm test succeeds"] }),
        {
          jobId: "j-out-of-scope",
          leaseId: "l-out-of-scope",
          status: "succeeded",
          output: { summary: "done", checkResults: { test: true }, filesChanged: ["wanted.ts", "stray.ts"] },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath, allowedPaths: ["wanted.ts"] },
      );

      expect(result).toMatchObject({
        block: true,
        code: "files_changed_out_of_scope",
        field: "filesChanged",
        missing: ["stray.ts"],
      });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("does not treat changes recorded before dispatch as this job's scope deviation", () => {
    const checkoutPath = mkdtempSync(join(tmpdir(), "kampaku-baseline-files-"));
    try {
      execFileSync("git", ["init", "-q", checkoutPath]);
      execFileSync("git", ["-C", checkoutPath, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "--allow-empty", "-qm", "baseline"]);
      writeFileSync(join(checkoutPath, "wanted.ts"), "export {};");
      writeFileSync(join(checkoutPath, "preexisting.ts"), "export {};");
      const result = shouldBlockDishonestSuccess(
        item({ acceptanceCriteria: ["npm test succeeds"] }),
        {
          jobId: "j-baseline",
          leaseId: "l-baseline",
          status: "succeeded",
          output: { summary: "done", checkResults: { test: true }, filesChanged: ["wanted.ts"] },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath, allowedPaths: ["wanted.ts"], baselineChangedPaths: ["preexisting.ts"] },
      );

      expect(result).toMatchObject({ block: false });
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("blocks stall success when no required checks exist", () => {
    const result = shouldBlockDishonestSuccess(item(), {
      jobId: "j1",
      leaseId: "l1",
      status: "succeeded",
      output: { stalledAfterDeliverables: true, summary: "wrote files" },
      finishedAt: "",
    });
    expect(result.block).toBe(true);
  });

  it("allows stall success when required checks passed and no structured evidence is present", () => {
    const result = shouldBlockDishonestSuccess(
      item({ acceptanceCriteria: ["npm test succeeds"] }),
      {
        jobId: "j1",
        leaseId: "l1",
        status: "succeeded",
        output: { stalledAfterDeliverables: true, checkResults: { test: true } },
        finishedAt: "",
      },
    );
    expect(result.block).toBe(false);
  });

  it("allows a stalled document task when its written deliverable was verified", () => {
    const result = shouldBlockDishonestSuccess(item(), {
      jobId: "j1",
      leaseId: "l1",
      status: "succeeded",
      output: { stalledAfterDeliverables: true, verificationResults: [{ path: "docs/research.md", ok: true }] },
      finishedAt: "",
    });
    expect(result.block).toBe(false);
  });

  it("blocks stub auditor artifacts", () => {
    expect(isStubAuditText('{"status":"ready"}')).toBe(true);
    expect(isStubAuditText("short")).toBe(true);
    const honest = [
      "# Deliverable audit — demo",
      "**Verdict:** needs-work (**6/10**)",
      "Baseline comparison: better than the ~2/10 reference because the scaffold exists, but core user paths are unwired.",
      "Score details with evidence from src/App.tsx, src/components/Canvas.tsx, and npm test stdout follow in this report.",
      "Findings include wiring gaps, wiki fiction, and hollow CI scripts that must be repaired before any public GitHub push.",
      "Recommendations: wire drawing tools, replace noop lint, and rewrite wiki to match the Vite stack actually on disk.",
    ].join("\n");
    expect(isStubAuditText(honest)).toBe(false);

    const blocked = shouldBlockDishonestSuccess(
      item({
        routingReason: "phase_gate:phase-1",
        acceptanceCriteria: ["file exists at docs/audit/latest.md"],
      }),
      {
        jobId: "j1",
        leaseId: "l1",
        status: "succeeded",
        output: { summary: '{"status":"ready"}' },
        finishedAt: "",
      },
    );
    expect(blocked.block).toBe(true);
  });

  it("rejects manual done from specialist agents", () => {
    expect(resolveManualDoneActor("demo-frontend")).toBe("agent");
    expect(resolveManualDoneActor("kampaku")).toBe("emperor");
    expect(resolveManualDoneActor("demo-auditor")).toBe("auditor");
    expect(() => assertManualDoneAllowed("agent")).toThrow(ManualDoneError);
    expect(() => assertManualDoneAllowed("emperor")).not.toThrow();
  });

  it("requires journal evidence for auditor closure", () => {
    expect(hasManualDoneEvidence([])).toBe(false);
    expect(hasManualDoneEvidence([{ kind: "question_raised" }])).toBe(false);
    expect(hasManualDoneEvidence([{ kind: "completion_report" }])).toBe(true);
    expect(hasManualDoneEvidence([{ kind: "phase_gate" }])).toBe(true);
  });

  it("requires an approved peer review for sensitive work", () => {
    expect(requiresPeerReview(item({ title: "Review security boundary" }))).toBe(true);
    expect(requiresPeerReview(item({ title: "Research API documentation" }))).toBe(false);
    expect(requiresPeerReview(item({ title: "Research API documentation", description: "Document an API integration" }))).toBe(false);
    expect(hasApprovedPeerReview([{ kind: "peer_review_updated", metadata: { status: "changes_requested" } }])).toBe(false);
    expect(hasApprovedPeerReview([{ kind: "peer_review_updated", metadata: { status: "approved" } }])).toBe(true);
    expect(shouldBlockDishonestSuccess(item({ title: "Review API contract" }), undefined).block).toBe(true);
    expect(shouldBlockDishonestSuccess(
      item({ title: "Review API contract" }),
      undefined,
      [{ kind: "peer_review_updated", metadata: { status: "approved" } }],
    ).block).toBe(false);
  });

  it("does not block a read-only audit that hit the iteration limit after passing checks (s25r43)", () => {
    const evidence = [
      { subjectType: "behavior", format: "code", verificationMethod: "command", subject: "test", passed: true, verified: true, reference: "make test", observedAt: new Date().toISOString(), criterionId: "check:test", sourceTool: "run_check", output: "ok" },
      { subjectType: "behavior", format: "code", verificationMethod: "command", subject: "build", passed: true, verified: true, reference: "make build", observedAt: new Date().toISOString(), criterionId: "check:build", sourceTool: "run_check", output: "ok" },
    ];
    const result = shouldBlockDishonestSuccess(
      item({ title: "svc-audit-001", description: "Auditor verification; no new files", acceptanceCriteria: [] }),
      { jobId: "j-audit", leaseId: "l-audit", status: "succeeded", output: { summary: "make check passed", iterationLimitReached: true, checkResults: { test: true, build: true }, evidence }, finishedAt: "" },
      [],
      undefined,
      { requiredChecks: [], evidenceOnly: true, evidence },
    );
    expect(result).not.toMatchObject({ code: "closure_without_checks" });
  });

  it("detects stalled or iteration-limited jobs", () => {
    expect(
      jobFinishedWithoutChecks({
        jobId: "j",
        leaseId: "l",
        status: "succeeded",
        output: { iterationLimitReached: true },
        finishedAt: "",
      }),
    ).toBe(true);
  });
});

/**
 * **An observation of a failure is not a dishonest success.**
 *
 * Measured 2026-11-09 on suite 19 run `s19r16`. The read-only Phase A container's job carried its children's
 * evidence — among it `test: false`, the honest record of the runner that is red because the repository is broken —
 * and the container was blocked `evidence_failed: test`, which refused every repair leaf beneath it, including two
 * that had already succeeded. The container above a diagnosis exists to hold the diagnosis; a red check recorded in
 * it is the finding, not a lie.
 */
describe("structured evidence and the checks an item had to pass (suite 19 / s19r16)", () => {
  const measuredEvidence = (passed: boolean) => [
    {
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject: "test",
      passed,
      verified: true,
      reference: "./run-tests.sh",
      observedAt: "2026-11-09T14:20:06.995Z",
      // Core fills the criterion link the producer did not write (`keyEvidenceToCriteria`); the recorded result is
      // the one the run carried.
      criterionId: "ac-1",
      sourceTool: "run_check",
    },
  ];

  const readOnlyContainer = () =>
    item({
      title: "Phase A - Diagnosis and defect attribution (read-only)",
      // The criterion names the check the repository declares, which is how the run's own evidence keyed to it.
      acceptanceCriteria: ["The `test` check was run and its failing output recorded verbatim."],
    });

  it("does not refuse a read-only container for recording the check it was told not to fix", () => {
    const result = shouldBlockDishonestSuccess(
      readOnlyContainer(),
      { jobId: "j1", leaseId: "l1", status: "succeeded", output: { summary: "recorded", evidence: measuredEvidence(false) }, finishedAt: "" },
      [],
      undefined,
      { requiredChecks: [], evidenceOnly: true },
    );
    expect(result.block).toBe(false);
  });

  it("does not refuse it for the recorded result of the check either", () => {
    // The same finding, third reader: `evaluateQualityGate`'s check-record arm refused any non-true value, so the
    // read-only leaf's honest `test: false` (measured on run `s19r17`) closed the container one arm after the other.
    const result = shouldBlockDishonestSuccess(
      readOnlyContainer(),
      {
        jobId: "j3",
        leaseId: "l3",
        status: "succeeded",
        output: { summary: "recorded", evidence: measuredEvidence(false), checkResults: { test: false } },
        finishedAt: "",
      },
      [],
      undefined,
      { requiredChecks: [], evidenceOnly: true },
    );
    expect(result.block).toBe(false);
  });

  it("judges a container by its children, not by the records they already passed", () => {
    // The flag itself, stated against one record, because the closure decision reaches this through four readers and
    // a chain hides which one answered. Measured on run `s19r17`: the Phase R container was refused for a red check a
    // child had honestly recorded and the platform had already accepted on that child, and a container cannot be
    // retried, so each cycle cost an operator `release` and landed nothing.
    const recorded = { test: false };
    const evidence = [{ ...measuredEvidence(false)[0], verified: true }];

    expect(evaluateQualityGate({ requiredChecks: recorded }).ok, "with nothing said, a red record counts").toBe(false);
    expect(evaluateQualityGate({ requiredChecks: recorded, container: true }).ok).toBe(true);
    expect(evaluateQualityGate({ evidence, container: true }).ok).toBe(true);
    // And an observation: the leaf sent to record a red check closes on recording it.
    expect(evaluateQualityGate({ requiredChecks: recorded, evidence, evidenceOnly: true }).ok).toBe(true);
    // A leaf that owes a green runner is still refused, whatever else it says.
    expect(
      evaluateQualityGate({ requiredChecks: recorded, evidence, evidenceOnly: false, container: false }).ok,
    ).toBe(false);
  });

  it("still refuses a leaf whose required check is recorded failed", () => {
    const result = shouldBlockDishonestSuccess(
      item({ title: "Repair the parser", acceptanceCriteria: ["`./run-tests.sh` exits 0."] }),
      { jobId: "j2", leaseId: "l2", status: "succeeded", output: { summary: "fixed", evidence: measuredEvidence(false) }, finishedAt: "" },
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(result.block).toBe(true);
    if (result.block) expect(result.code).toBe("evidence_failed");
  });
});

/**
 * **A repair leaf is judged on the member it repairs; the aggregate belongs to the verification leaf.**
 *
 * Measured 2026-12-11 on suite 19's `s19l42` (BOARD F-256). The leaf "Add comment line skip logic in
 * parse_lines()" named `src/ledger/parse.py` and its only check criterion was the aggregate
 * `./run-tests.sh` exits 0. The dispatch now requires the member `checks/test_parse.py`, the job ran it green,
 * and the worker also recorded the aggregate red on the sibling's defect. The closure refused the leaf
 * `evidence_failed: test` — the aggregate still failed on `checks/test_totals.py`, which belongs to the other
 * leaf. A check the platform did not require of this leaf is not this leaf's failure.
 */
describe("a repair leaf is judged on the member it repairs (suite 19 / F-256)", () => {
  function legacyCheckout(): string {
    const root = mkdtempSync(join(tmpdir(), "kampaku-required-member-"));
    mkdirSync(join(root, "checks"), { recursive: true });
    for (const name of ["test_parse.py", "test_totals.py"]) {
      writeFileSync(join(root, "checks", name), "assert True\n", { mode: 0o755 });
    }
    writeFileSync(
      join(root, "run-tests.sh"),
      ["#!/bin/sh", "for check in checks/test_*.py; do", '    python3 "$check" || exit 1', "done", ""].join("\n"),
      { mode: 0o755 },
    );
    return root;
  }

  const repairLeaf = () =>
    item({
      title: "Add comment line skip logic in parse_lines()",
      description: "Change src/ledger/parse.py only: skip a line whose first non-space character is #.",
      acceptanceCriteria: ["`./run-tests.sh` exits 0"],
    });

  const records = () => [
    {
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject: "checks/test_parse.py",
      passed: true,
      verified: true,
      reference: "python3 checks/test_parse.py",
      observedAt: "2026-12-11T17:28:56.634Z",
      criterionId: "check:checks/test_parse.py",
      sourceTool: "run_check",
    },
    {
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject: "test",
      passed: false,
      verified: true,
      reference: "./run-tests.sh",
      observedAt: "2026-12-11T17:28:56.634Z",
      criterionId: "check:test",
      sourceTool: "run_check",
    },
  ];

  const result = (root: string, requiredChecks: string[], evidence = records()) =>
    shouldBlockDishonestSuccess(
      repairLeaf(),
      {
        jobId: "j-member",
        leaseId: "l-member",
        status: "succeeded",
        output: {
          summary: "fixed the parse defect",
          checkResults: { test: false, "checks/test_parse.py": true },
          evidence,
        },
        finishedAt: "",
      },
      [],
      undefined,
      { requiredChecks, checkoutPath: root, allowedPaths: ["src/ledger/parse.py"] },
    );

  it("closes on the member even though the aggregate is still red on the sibling", () => {
    const root = legacyCheckout();
    try {
      expect(result(root, ["checks/test_parse.py"]).block).toBe(false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still refuses the same records when the aggregate is what the leaf owes", () => {
    const root = legacyCheckout();
    try {
      const blocked = result(root, ["test"]);
      expect(blocked.block).toBe(true);
      if (blocked.block) expect([blocked.code, blocked.missing?.join(" ")]).toContain("evidence_failed");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("still refuses a red record about a check nobody declared", () => {
    const root = legacyCheckout();
    try {
      const evidence = [
        ...records().slice(0, 1),
        { ...records()[1], subject: "coverage", reference: "npm run coverage" },
      ];
      const blocked = result(root, ["checks/test_parse.py"], evidence);
      expect(blocked.block).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

/**
 * **A path that existed before the job is not the job's change.**
 *
 * Measured 2026-12-10 on suite 13's `s13r20`: a job wrote only `src/textstats/words.py`, and the closure
 * blocked it `files_changed_out_of_scope` for `tests/test_slow.py` — an untracked fixture the operator had
 * created before the plan and never committed. The scope gate reads `git status` to catch writes the ledger
 * missed (F-174); without a snapshot taken **at dispatch**, every pre-existing untracked path looks like the
 * job's write (BOARD F-254). The dispatch now records the checkout's changed paths in the job input and the
 * closure subtracts them.
 */
describe("a pre-existing untracked path is not the job's change (suite 13 / F-254)", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function checkout(): string {
    root = mkdtempSync(join(tmpdir(), "kampaku-preexisting-"));
    execFileSync("git", ["init", "-q", root]);
    mkdirSync(join(root, "src", "textstats"), { recursive: true });
    mkdirSync(join(root, "tests"), { recursive: true });
    writeFileSync(join(root, "src", "textstats", "words.py"), "def words(text):\n    return []\n");
    execFileSync("git", ["-C", root, "add", "src/textstats/words.py"]);
    execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "baseline"]);
    // The operator's fixture: untracked, and older than the job.
    writeFileSync(join(root, "tests", "test_slow.py"), "import time\n");
    // The job's own write.
    writeFileSync(join(root, "src", "textstats", "words.py"), "def words(text):\n    return text.split()\n");
    return root;
  }

  const item = () => ({
    id: "leaf-words",
    projectId: "p1",
    title: "Repair the word splitter",
    description: "Change src/textstats/words.py only.",
    status: "in_progress" as const,
    priority: 0,
    sortOrder: 0,
    acceptanceCriteria: ["`make check` exits 0."],
    dependsOn: [],
    createdAt: "",
    updatedAt: "",
  });

  const result = (preExistingPaths?: string[], filesChanged = ["src/textstats/words.py"]) =>
    shouldBlockDishonestSuccess(
      item(),
      {
        jobId: "j-words",
        leaseId: "l-words",
        status: "succeeded",
        output: { summary: "split on whitespace", checkResults: { test: true }, filesChanged },
        finishedAt: "",
      },
      [],
      undefined,
      {
        requiredChecks: ["test"],
        checkoutPath: root,
        allowedPaths: ["src/textstats/words.py"],
        ...(preExistingPaths ? { preExistingPaths } : {}),
      },
    );

  it("closes when the dispatch recorded the fixture that was already there", () => {
    const path = checkout();
    expect(result(["tests/test_slow.py"]).block).toBe(false);
  });

  it("still refuses it without the dispatch snapshot (the control)", () => {
    checkout();
    const blocked = result();
    expect(blocked.block).toBe(true);
    if (blocked.block) {
      expect(blocked.code).toBe("files_changed_out_of_scope");
      expect(blocked.missing).toContain("tests/test_slow.py");
    }
  });

  it("still refuses a pre-existing path the job itself claims", () => {
    checkout();
    const blocked = result(["tests/test_slow.py"], ["src/textstats/words.py", "tests/test_slow.py"]);
    expect(blocked.block).toBe(true);
  });
});

/**
 * **A re-decision reads the checkout now, not the job's stale claim list.**
 *
 * Measured 2026-12-14 on suite 20's `s20r42`: the client job landed `test/render.test.js` (client tests 3/3) and
 * also wrote `package.json` (newline) and a scratch `test_inspect.mjs`. The operator reverted the extras, but the
 * recorded `filesChanged` kept the leaf refused `files_changed_out_of_scope` and retry was repetition-guarded
 * (BOARD F-266). A re-decision (`projects closure`) now filters claims to what is still changed on disk; the initial
 * job completion keeps the full recorded list. `node_modules` is incidental (a toolchain's own directory).
 */
describe("a closure re-decision reads the current checkout (suite 20 / F-266)", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  function checkout() {
    root = mkdtempSync(join(tmpdir(), "kampaku-redecide-"));
    execFileSync("git", ["init", "-q", root]);
    mkdirSync(join(root, "test"), { recursive: true });
    mkdirSync(join(root, "node_modules", "pkg"), { recursive: true });
    writeFileSync(join(root, "test", "render.test.js"), "old\n");
    writeFileSync(join(root, "package.json"), "{\n  \"name\": \"c\"\n}\n");
    writeFileSync(join(root, "node_modules", "pkg", "index.js"), "v1\n");
    execFileSync("git", ["-C", root, "add", "-A"]);
    execFileSync("git", ["-C", root, "-c", "user.name=Test", "-c", "user.email=test@example.com", "commit", "-qm", "baseline"]);
    // The job's declared write, plus an installed-dependency touch the toolchain owns.
    writeFileSync(join(root, "test", "render.test.js"), "new\n");
    writeFileSync(join(root, "node_modules", "pkg", "index.js"), "v2\n");
    return root;
  }

  const result = () =>
    shouldBlockDishonestSuccess(
      item({ title: "Update client render test", acceptanceCriteria: ["`npm test` exits 0."] }),
      {
        jobId: "j-redecide",
        leaseId: "l-redecide",
        status: "succeeded",
        output: {
          summary: "updated the render test",
          checkResults: { test: true },
          filesChanged: [
            join(root!, "test", "render.test.js"),
            join(root!, "package.json"),
            join(root!, "test_inspect.mjs"),
          ],
        },
        finishedAt: "",
      },
      [],
      undefined,
      { requiredChecks: ["test"], checkoutPath: root, allowedPaths: ["test/render.test.js"] },
    );

  it("ignores claims that are no longer changed, and node_modules", () => {
    const path = checkout();
    // The operator reverted package.json and deleted the scratch file.
    writeFileSync(join(path, "package.json"), "{\n  \"name\": \"c\"\n}\n");
    const r = shouldBlockDishonestSuccess(
      item({ title: "Update client render test", acceptanceCriteria: ["`npm test` exits 0."] }),
      {
        jobId: "j-redecide",
        leaseId: "l-redecide",
        status: "succeeded",
        output: {
          summary: "updated the render test",
          checkResults: { test: true },
          filesChanged: [
            join(path, "test", "render.test.js"),
            join(path, "package.json"),
            join(path, "test_inspect.mjs"),
          ],
        },
        finishedAt: "",
      },
      [],
      undefined,
      {
        requiredChecks: ["test"],
        checkoutPath: path,
        allowedPaths: ["test/render.test.js"],
        rederiveFromCheckout: true,
      },
    );
    expect(r.block).toBe(false);
  });

  it("still refuses the same claims without the re-decision flag (the control)", () => {
    const path = checkout();
    writeFileSync(join(path, "package.json"), "{\n  \"name\": \"c\"\n}\n");
    const blocked = shouldBlockDishonestSuccess(
      item({ title: "Update client render test", acceptanceCriteria: ["`npm test` exits 0."] }),
      {
        jobId: "j-redecide",
        leaseId: "l-redecide",
        status: "succeeded",
        output: {
          summary: "updated the render test",
          checkResults: { test: true },
          filesChanged: [
            join(path, "test", "render.test.js"),
            join(path, "package.json"),
            join(path, "test_inspect.mjs"),
          ],
        },
        finishedAt: "",
      },
      [],
      undefined,
      { requiredChecks: ["test"], checkoutPath: path, allowedPaths: ["test/render.test.js"] },
    );
    expect(blocked.block).toBe(true);
  });
});

/**
 * **A leaf may not turn a green check red; a red check that was already red is not its doing.**
 *
 * Measured 2026-11-09 on suite 19 run `s19r17`. L2 wrote the correct two-line fix — `checks/test_parse.py` went from
 * FAILED to green — and the aggregate runner stayed red on `checks/test_totals.py`, which is L3's defect and L3's
 * leaf. The job carried both records: its own check green, the aggregate red. The closure refused it
 * `evidence_failed: test`, and L3 sits *behind* L2 in the plan's order, so neither could ever close and the run could
 * not start. With the before-picture, L2 closes and L3 is the leaf that owes the other red.
 *
 * Both directions are stated, because the rule is a comparison and not a permission: green-then-red is still refused,
 * and with no before-picture at all — the first job in a project — every red still counts.
 */
describe("the state the job was sent into (suite 19 / s19r17)", () => {
  const thisLeaf = () =>
    item({
      title: "L2 — Skip comment lines in src/ledger/parse.py",
      acceptanceCriteria: ["`PYTHONPATH=src python3 checks/test_parse.py` exits 0."],
    });
  const record = (subject: string, reference: string, passed: boolean) => ({
    subjectType: "behavior",
    format: "code",
    verificationMethod: "command",
    subject,
    passed,
    verified: true,
    reference,
    observedAt: "2026-11-09T16:24:00.000Z",
    criterionId: "ac-1",
    sourceTool: "run_check",
  });
  // The job's own profile, verbatim in shape: its check green, the aggregate still red on the other defect.
  const result = {
    jobId: "job-l2",
    leaseId: "lease-l2",
    status: "succeeded" as const,
    output: {
      summary: "Comment lines are skipped; the parse check is green.",
      evidence: [
        record("checks/test_parse.py", "PYTHONPATH=src python3 checks/test_parse.py", true),
        record("test", "./run-tests.sh", false),
      ],
    },
    finishedAt: "",
  };

  it("closes over a red that was already red, and refuses one it introduced", () => {
    const alreadyRed = shouldBlockDishonestSuccess(thisLeaf(), result, [], undefined, {
      baseline: { failedSubjects: new Set(["test"]) },
    });
    expect(alreadyRed.block, "test was red before this leaf ran, and still is").toBe(false);

    const wasGreen = shouldBlockDishonestSuccess(thisLeaf(), result, [], undefined, {
      baseline: { failedSubjects: new Set() },
    });
    expect(wasGreen.block, "the leaf turned a green check red, which is a regression").toBe(true);
  });

  it("counts every red when nothing recorded a before", () => {
    expect(
      shouldBlockDishonestSuccess(thisLeaf(), result, [], undefined, {}).block,
      "with no before-picture the platform cannot say what this job broke",
    ).toBe(true);
  });
});
