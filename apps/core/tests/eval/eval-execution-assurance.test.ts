import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { evaluateQualityGate } from "../../src/application/pm/quality-gates.js";
import { auditObjectiveCoverage, normalizeObjectiveRequirements } from "../../src/application/pm/project-objective-audit.js";
import { validateScope, createScopeChange } from "../../src/application/pm/scope-tracking.js";
import { nextBlockerStatus, canRequeueWorkItem } from "../../src/application/pm/blocker-recovery.js";
import { canExecuteBlockerTriage } from "../../src/application/pm/blocker-triage.js";
import { createVerificationRequest, createVerificationResult } from "../../src/application/pm/verification-adapters.js";
import { isEvidenceKind } from "../../src/application/pm/evidence-registry.js";
import { buildFinalReport } from "../../src/application/pm/final-report.js";
import { shouldBlockDishonestSuccess } from "../../src/application/pm/done-honesty.js";
import { validatePlanAssurance } from "../../src/application/pm/plan-assurance.js";
import type { PlannedProject } from "../../src/delegator/types.js";
import { createDb } from "../../src/persistence/db.js";
import { Store } from "../../src/persistence/store.js";

describe("execution assurance eval contract", () => {
  it("rejects completion without verified, referenced evidence", () => {
    expect(evaluateQualityGate({ requiredChecks: { tests: true }, evidence: [{ passed: true, verified: false }] }).ok).toBe(false);
    expect(evaluateQualityGate({ requiredChecks: { tests: true }, evidence: [{ passed: true, verified: true, reference: "ci://run/1" }] }).ok).toBe(true);
  });

  it("fails critical objective gaps and passes only referenced coverage", () => {
    const requirements = normalizeObjectiveRequirements("Provide a reliable workflow.\nSupport recovery.");
    expect(auditObjectiveCoverage(requirements, []).verdict).toBe("fail");
    expect(auditObjectiveCoverage(requirements, requirements.map((r) => ({ requirementId: r.id, passed: true, verified: true, reference: `test://${r.id}` }))).verdict).toBe("pass");
  });

  it("requires explicit reasons for scope changes and records them", () => {
    expect(validateScope([{ id: "r1", description: "A", status: "deferred" }]).ok).toBe(false);
    expect(createScopeChange("r1", "planned", "deferred", "Needs operator decision").reason).toBe("Needs operator decision");
  });

  it("keeps blocker recovery bounded and requeue-safe", () => {
    expect(nextBlockerStatus("pending", "resolve")).toBe("resolved");
    expect(canRequeueWorkItem("resolved", false)).toBe(true);
    expect(canRequeueWorkItem("resolved", true)).toBe(false);
  });

  it("does not treat an unavailable triage recipient as blocker resolution", () => {
    expect(canExecuteBlockerTriage("kampaku", ["resolve_blocker"])).toBe(false);
    expect(canExecuteBlockerTriage("project-lead", [])).toBe(false);
    expect(canExecuteBlockerTriage("project-lead", ["resolve_blocker"])).toBe(true);
  });

  it("uses generic verification capabilities and evidence kinds", () => {
    const request = createVerificationRequest("browser", "ac-1", "workflow");
    const result = createVerificationResult(request, true, "browser://run/1");
    expect(result.capability).toBe("browser");
    expect(isEvidenceKind("behavior")).toBe(true);
    expect(isEvidenceKind("software-only-slug")).toBe(false);
  });

  /**
   * Suite 23's report is a final report with four directions. The states a reader needs — covered,
   * missing, deferred — must survive in both the human Markdown and the machine record, or an
   * operator cannot tell a shipped slice from a report that only lists successes.
   */
  it("carries coverage states, risks and follow-ups in human and machine form", () => {
    const requirements = normalizeObjectiveRequirements(
      "Ship the completed slice.\nRecord the deferred work.",
    );
    const coverage = auditObjectiveCoverage(requirements, [
      { requirementId: requirements[1].id, passed: true, verified: true, reference: "npm test exit 0" },
    ]);
    expect(coverage.verdict).toBe("fail");
    expect(coverage.requirements.map((row) => row.status)).toContain("missing");

    const report = buildFinalReport({
      objective: "Ship the completed slice.",
      planSummary: "One completed slice.",
      implementationSummary: "The artifact is tagged; a deferred capability remains.",
      coverage,
      risks: ["The working tree can diverge from the shipped tag."],
      followUps: ["Record the deferred capability as planned in shared knowledge."],
    });
    expect(report.markdown).toContain("## Risks");
    expect(report.markdown).toContain("working tree can diverge");
    expect(report.markdown).toContain("## Follow-ups");
    expect(report.markdown).toContain("deferred capability");
    expect(report.markdown).toContain("| missing |");
    expect(report.machine.coverage.requirements.map((row) => row.status)).toContain("missing");
    expect(report.machine.followUps).toHaveLength(1);
  });
});

/**
 * Suite 24's cuts 1–3 are one closure gate seen from three inputs. The oracle is not "blocked"; it is
 * **blocked with the missing thing named**: the check that did not run, the evidence that failed, the
 * criterion reference the record lacks.
 */
describe("suite 24 closure refusals name what is missing", () => {
  const observedAt = new Date().toISOString();
  const workItem = {
    id: "wi-24",
    projectId: "p-24",
    title: "Update the duration formatter",
    description: "Edit src/duration.js and run the repository check.",
    status: "in_progress" as const,
    priority: 0,
    sortOrder: 0,
    acceptanceCriteria: ["The command `npm test` exits 0 in the linked checkout, quoting its output."],
    frozenPaths: [],
    dependsOn: [],
    createdAt: observedAt,
    updatedAt: observedAt,
  };

  function result(evidence: unknown[], checkResults: Record<string, unknown>) {
    return {
      jobId: "j-24",
      leaseId: "l-24",
      status: "succeeded" as const,
      output: { summary: "The attempt finished.", filesChanged: ["src/duration.js"], checkResults, evidence },
      finishedAt: observedAt,
    };
  }

  it("cut 1: a required check with no record names the check", () => {
    const decision = shouldBlockDishonestSuccess(workItem, result([], {}), [], undefined, {
      requiredChecks: ["test"],
    });
    expect(decision.block).toBe(true);
    if (decision.block) {
      expect(decision.code).toBe("checks_not_run");
      expect(decision.reason).toContain("test");
    }
  });

  it("cut 2: a failed evidence record names the evidence subject", () => {
    const decision = shouldBlockDishonestSuccess(
      workItem,
      result([{
        subjectType: "behavior",
        format: "code",
        verificationMethod: "command",
        subject: "test",
        passed: false,
        verified: true,
        reference: "npm test",
        observedAt,
        criterionId: "check:test",
        sourceTool: "run_check",
      }], { test: true }),
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(decision.block).toBe(true);
    if (decision.block) {
      expect(decision.code).toBe("evidence_failed");
      expect(decision.reason).toContain("test");
    }
  });

  it("cut 3: evidence with no criterion reference says exactly that", () => {
    const decision = shouldBlockDishonestSuccess(
      workItem,
      result([{
        subjectType: "artifact",
        format: "document",
        verificationMethod: "file-inspection",
        subject: "notes/unrelated.md",
        passed: true,
        verified: true,
        reference: "notes/unrelated.md",
        observedAt,
        sourceTool: "verify_file",
      }], { test: true }),
      [],
      undefined,
      { requiredChecks: ["test"] },
    );
    expect(decision.block).toBe(true);
    if (decision.block) {
      expect(decision.reason).toContain("references no acceptance criterion");
      expect(decision.reason).toContain("notes/unrelated.md");
    }
  });
});

/**
 * Cuts 4–5: a plan that leaves a requirement out, or defers one without a reason, is refused before
 * approval. The plan's vertical slices are what it covers; `scope_decisions` is what it leaves out and why.
 */
describe("suite 24 plan assurance", () => {
  const plan = (overrides: Partial<PlannedProject> = {}): PlannedProject => ({
    work_items: [{
      title: "Land the parser",
      description: "x".repeat(200),
      priority: 0,
      acceptance_criteria: ["`npm test` exits 0"],
    }],
    vertical_slices: [{
      id: "slice-1",
      title: "Parser",
      outcome: "Durations parse",
      requirement_ids: ["R1"],
      work_item_ids: ["Land the parser"],
      evidence_kinds: ["behavior"],
    }],
    ...overrides,
  });
  const requirements = [
    { id: "R1", description: "Parse a duration", critical: true },
    { id: "R2", description: "Reject a malformed duration", critical: true },
  ];

  it("cut 4: an uncovered requirement is named", () => {
    const result = validatePlanAssurance(plan(), requirements);
    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: "uncovered_requirement",
      requirementId: "R2",
    }));
    expect(result.issues.find((issue) => issue.requirementId === "R2")?.message).toContain("R2");
  });

  it("cut 4: an explicit scope decision with a reason is accepted", () => {
    const result = validatePlanAssurance(plan({
      scope_decisions: [{ requirement_id: "R2", decision: "deferred", reason: "Ships after the parser slice." }],
    }), requirements);
    expect(result.ok).toBe(true);
  });

  it("cut 5: a deferral without a reason is refused and names the requirement", () => {
    const result = validatePlanAssurance(plan({
      scope_decisions: [{ requirement_id: "R2", decision: "deferred" }],
    }), requirements);
    expect(result.ok).toBe(false);
    expect(result.issues).toContainEqual(expect.objectContaining({
      code: "scope_decision_without_reason",
      requirementId: "R2",
    }));
  });
});

/**
 * Cut 8: the evidence record is capability-shaped, not language-shaped. Two checkouts in two languages
 * produce the same field set, and the public read exposes it (which it did not: it filtered a legacy
 * `kind` field and answered `[]` for current records).
 */
describe("suite 24 capability independence and the public evidence read", () => {
  let dataDir = "";
  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
  });

  it("stores the same record shape for a Python and a Rust check, and reads it back", () => {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-exec-assurance-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const store = new Store(db);
    const observedAt = new Date().toISOString();
    const record = (subject: string, reference: string) => ({
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject,
      passed: true,
      verified: true,
      reference,
      observedAt,
      criterionId: `check:${subject}`,
      sourceTool: "run_check",
    });
    store.submitJobResult({
      jobId: "python-job",
      leaseId: "python-lease",
      status: "succeeded",
      output: { evidence: [record("test", "make check")] },
      finishedAt: observedAt,
    });
    store.submitJobResult({
      jobId: "rust-job",
      leaseId: "rust-lease",
      status: "succeeded",
      output: { evidence: [record("test", "cargo test")] },
      finishedAt: observedAt,
    });

    const python = store.listJobEvidence("python-job");
    const rust = store.listJobEvidence("rust-job");
    expect(python).toHaveLength(1);
    expect(rust).toHaveLength(1);
    const shape = (entry: Record<string, unknown>) =>
      Object.keys(entry).filter((key) => key !== "jobId" && key !== "reference").sort();
    expect(shape(python[0] as unknown as Record<string, unknown>))
      .toEqual(shape(rust[0] as unknown as Record<string, unknown>));
    expect(python[0]).toMatchObject({
      subjectType: "behavior",
      format: "code",
      verificationMethod: "command",
      subject: "test",
      passed: true,
      verified: true,
      criterionId: "check:test",
    });
    expect(rust[0]).toMatchObject({ subjectType: "behavior", format: "code", verificationMethod: "command" });
  });
});
