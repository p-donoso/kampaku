/**
 * @module application/pm/capability-provisioning
 *
 * **A capability gap is a manufacturing order, not a wall.**
 *
 * Measured 2026-12-02 on eval suite 21's run `s21r3`. The plan was correct — four leaves, one concern — and the
 * project's only seat held governance skills and no implementation capability. `get_agent_capacity` answered
 * `missingSkills: code-implementation, testing, bug-fix` and `status: saturated`, with the recommendation *"do not
 * assign until required skills are available"*. Two jobs each spent a 24-call budget re-reading the checkout for a
 * tool they do not hold, expired, and wrote nothing. The front office then asked the emperor whether to author a
 * skill and create a fixer seat; he said yes, and the seat took **one turn** to create.
 *
 * So the answer the tool gave was true and useless. *"Do not assign"* is a verdict, and the thing it should have been
 * was an order: which seat, which skill, and what to build. This module turns the gap into that order, in the only
 * four shapes that exist:
 *
 * | Reading | What it means | What the caller does |
 * |---------|---------------|----------------------|
 * | `proceed` | This seat holds every required skill | Dispatch |
 * | `route_to_seat` | Another seat already holds all of them | Dispatch there — do not fork |
 * | `extend_seat` | A seat holds most of them, and it has the project's memory | Add the rest to that seat |
 * | `author_cargo` | Nobody holds any of it | Author a cargo from the nearest template and instantiate it |
 *
 * **Extend before fork** is the rule the order encodes: a fresh seat arrives with zero history of the repository, so
 * its first job is re-reading what the existing seat already knows. Only throughput (two leaves at once) and
 * independence (a reviewer must not be the author) justify a fork, and neither is a capability question.
 *
 * `author_cargo` is the only reading that needs the operator, and only the **first time**: instantiating a known
 * archetype again is data, not a new decision.
 */

/** One seat and the skill slugs it holds. */
export interface SeatCapability {
  agentId: string;
  slug: string;
  skills: string[];
  /** Whether this seat holds the project's memory (i.e. has already worked in this project). */
  inProject?: boolean;
}

export type ProvisioningAction = "proceed" | "route_to_seat" | "extend_seat" | "author_cargo";

export interface ProvisioningOrder {
  action: ProvisioningAction;
  /** Every skill the work needs and the seat under inspection does not hold. */
  missing: string[];
  /** The seat to dispatch to, or to extend. Absent for `proceed` and `author_cargo`. */
  target?: { agentId: string; slug: string };
  /** What to add, or what to author. Empty for `proceed`. */
  skills: string[];
  /** True only when the factory has to invent an archetype: the one case that is the operator's call. */
  operatorDecisionRequired: boolean;
  reason: string;
}

/**
 * Decide the order for one seat against the work it is being asked to do.
 *
 * Deliberately pure: the caller supplies the seats and their skills, so the rule is testable without a database and
 * the planner can ask the same question at plan time that the tool asks at dispatch time.
 */
export function resolveProvisioning(input: {
  requiredSkills: string[];
  focus: SeatCapability;
  /** Every seat the factory knows about, including the focus seat. Order is not significant. */
  seats: SeatCapability[];
}): ProvisioningOrder {
  const required = dedupe(input.requiredSkills);
  const missingFromFocus = required.filter((skill) => !input.focus.skills.includes(skill));

  if (missingFromFocus.length === 0) {
    return {
      action: "proceed",
      missing: [],
      skills: [],
      operatorDecisionRequired: false,
      reason: `${input.focus.slug} holds every required skill.`,
    };
  }

  const others = input.seats.filter((seat) => seat.agentId !== input.focus.agentId);
  const scored = others
    .map((seat) => {
      const covers = missingFromFocus.filter((skill) => seat.skills.includes(skill));
      return { seat, covers };
    })
    .filter((entry) => entry.covers.length > 0)
    // A seat that already works in this project beats one that would arrive a stranger, and coverage beats both.
    .sort(
      (a, b) =>
        b.covers.length - a.covers.length ||
        Number(Boolean(b.seat.inProject)) - Number(Boolean(a.seat.inProject)) ||
        a.seat.slug.localeCompare(b.seat.slug),
    );

  const best = scored[0];
  if (best && best.covers.length === missingFromFocus.length) {
    return {
      action: "route_to_seat",
      missing: [],
      target: { agentId: best.seat.agentId, slug: best.seat.slug },
      skills: [],
      operatorDecisionRequired: false,
      reason: `${best.seat.slug} already holds every skill the work needs (${missingFromFocus.join(", ")}), and ${input.focus.slug} does not. Dispatch to it rather than creating a seat.`,
    };
  }

  if (best) {
    const stillMissing = missingFromFocus.filter((skill) => !best.seat.skills.includes(skill));
    return {
      action: "extend_seat",
      missing: stillMissing,
      target: { agentId: best.seat.agentId, slug: best.seat.slug },
      skills: stillMissing,
      operatorDecisionRequired: false,
      reason:
        `${best.seat.slug} holds ${best.covers.length} of the ${missingFromFocus.length} missing skills ` +
        `(${best.covers.join(", ")})${best.seat.inProject ? " and already works in this project" : ""}. ` +
        `Add ${stillMissing.join(", ")} to that seat: extending it keeps the project's memory, and a new seat would ` +
        "start by re-reading what that one already knows.",
    };
  }

  return {
    action: "author_cargo",
    missing: missingFromFocus,
    skills: missingFromFocus,
    operatorDecisionRequired: true,
    reason:
      `No seat in the factory holds ${missingFromFocus.join(", ")}. This is a new archetype: author a cargo from ` +
      "the closest template in the catalog, instantiate it in this project, and give it a cheap probe before it " +
      "takes a multi-leaf plan.",
  };
}

function dedupe(values: string[]): string[] {
  return [...new Set(values.filter((value) => Boolean(value)))];
}
