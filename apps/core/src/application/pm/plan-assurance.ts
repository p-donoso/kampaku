/**
 * @module application/pm/plan-assurance
 *
 * **The plan is where an omitted requirement becomes an omission.**
 *
 * The objective-coverage audit classifies requirements at the end of a project; by then a requirement that
 * was never planned has no leaf to point at, and the only honest answer left is *missing*. Suite 24 asks for
 * the earlier decision: a plan that leaves a critical requirement uncovered, with no recorded scope decision,
 * is refused **before approval**; a deferral is accepted only with its reason.
 *
 * The reading is deterministic and it is the plan's own vocabulary:
 *
 * - a requirement is **covered** when at least one vertical slice names it in `requirement_ids`;
 * - a requirement may instead be **deferred** or **rejected** by a `scope_decisions` entry, which must carry a
 *   non-empty reason — a deferral without a rationale is a disappearance with a label;
 * - a requirement in neither list is **uncovered** and names itself in the refusal.
 *
 * Nothing here guesses at prose or at a model's intent. The caller supplies the requirement records (they are
 * the same `ObjectiveRequirement` shape the coverage audit uses), and the plan declares what it covers.
 */

import type { PlannedProject } from "../../delegator/types.js";
import type { ObjectiveRequirement } from "./project-objective-audit.js";

export type PlanAssuranceIssueCode =
  | "uncovered_requirement"
  | "scope_decision_without_reason"
  | "unknown_requirement_reference"
  | "duplicate_scope_decision";

export interface PlanAssuranceIssue {
  code: PlanAssuranceIssueCode;
  requirementId?: string;
  message: string;
}

export interface PlanAssuranceResult {
  ok: boolean;
  issues: PlanAssuranceIssue[];
  /** Per-requirement disposition, for a surface that wants to show the plan's coverage. */
  coverage: Array<{
    requirementId: string;
    description: string;
    status: "covered" | "deferred" | "rejected" | "uncovered";
    reason?: string;
  }>;
}

export function validatePlanAssurance(
  plan: Pick<PlannedProject, "vertical_slices" | "scope_decisions" | "work_items">,
  requirements: ObjectiveRequirement[],
): PlanAssuranceResult {
  const issues: PlanAssuranceIssue[] = [];
  const known = new Map(requirements.map((requirement) => [requirement.id, requirement]));
  const referenced = new Set<string>();
  for (const slice of plan.vertical_slices ?? []) {
    for (const id of slice.requirement_ids ?? []) {
      const requirementId = id.trim();
      if (!requirementId) continue;
      if (!known.has(requirementId)) {
        issues.push({
          code: "unknown_requirement_reference",
          requirementId,
          message:
            `Vertical slice "${slice.title}" references requirement ${requirementId}, ` +
            "which is not in the objective's requirement list.",
        });
        continue;
      }
      referenced.add(requirementId);
    }
  }

  const decisions = new Map<string, { decision: "planned" | "deferred" | "rejected"; reason?: string }>();
  for (const decision of plan.scope_decisions ?? []) {
    const requirementId = decision.requirement_id.trim();
    if (!known.has(requirementId)) {
      issues.push({
        code: "unknown_requirement_reference",
        requirementId,
        message:
          `Scope decision names requirement ${requirementId}, ` +
          "which is not in the objective's requirement list.",
      });
      continue;
    }
    if (decisions.has(requirementId)) {
      issues.push({
        code: "duplicate_scope_decision",
        requirementId,
        message: `Requirement ${requirementId} has more than one scope decision; one requirement, one decision.`,
      });
      continue;
    }
    decisions.set(requirementId, { decision: decision.decision, reason: decision.reason });
  }

  const coverage: PlanAssuranceResult["coverage"] = [];
  for (const requirement of requirements) {
    const decision = decisions.get(requirement.id);
    if (decision && decision.decision !== "planned") {
      if (!decision.reason?.trim()) {
        issues.push({
          code: "scope_decision_without_reason",
          requirementId: requirement.id,
          message:
            `Requirement ${requirement.id} is ${decision.decision} with no reason. ` +
            "State why it is left out; a decision without a rationale cannot be reviewed.",
        });
        coverage.push({
          requirementId: requirement.id,
          description: requirement.description,
          status: decision.decision,
        });
        continue;
      }
      coverage.push({
        requirementId: requirement.id,
        description: requirement.description,
        status: decision.decision,
        reason: decision.reason.trim(),
      });
      continue;
    }
    if (referenced.has(requirement.id)) {
      coverage.push({
        requirementId: requirement.id,
        description: requirement.description,
        status: "covered",
      });
      continue;
    }
    issues.push({
      code: "uncovered_requirement",
      requirementId: requirement.id,
      message:
        `Requirement ${requirement.id} ("${requirement.description}") is not covered by any vertical ` +
        "slice and has no scope decision. Add a slice, or record a deferral or rejection with its reason.",
    });
    coverage.push({
      requirementId: requirement.id,
      description: requirement.description,
      status: "uncovered",
    });
  }

  return { ok: issues.length === 0, issues, coverage };
}
