/**
 * @module application/pm/dispatch-capability
 *
 * **A release is refused for what the seat can do, in a sentence, before a job is spent.**
 *
 * Measured 2026-12-02 on eval suite 21's run `s21r3`, on a four-leaf plan for one regex. The project's lead held
 * eighteen skills and none of them carried `code.agent`; the plan dispatched anyway, twice. Each job spent a 24-call
 * budget re-reading the checkout for a tool the seat does not hold, expired, and wrote nothing — 48 model calls,
 * zero lines. The front office then asked the emperor whether to author a capability, he said yes, and the seat took
 * one turn to build.
 *
 * So the check that was missing is not *"is the seat free"* (`get_agent_capacity` answered that) and not *"can a
 * worker lease this"* (`assertWorkCanBeLeased` answered that). It is **can the seat that owns this leaf do this
 * leaf** — and the answer has to be an order rather than a refusal, because the capability can be manufactured:
 *
 * - another seat in the project already carries it → **route** the leaf to that seat;
 * - a catalog skill carries it → **assign** that skill to the assignee, which keeps the project's memory;
 * - nothing carries it → **refuse with the order**: name the capability, name what to author, and spend no job.
 *
 * The last case is the only one that reaches the operator, and it reaches them before a job is queued rather than
 * after two have expired.
 */

import { resolveProvisioning, type SeatCapability } from "./capability-provisioning.js";

/** The capability a job that writes code requires. `createGoalWithPlan` stamps the same string on every project job. */
export const WRITING_CAPABILITY = "code.agent";

/** One seat as this check reads it: what it carries, and whether it already works in this project. */
export interface DispatchSeat extends SeatCapability {
  /** The capability tags its assigned skills carry — `code.agent` and friends. */
  capabilities: string[];
  parentId?: string | null;
  /** The capability tags are what counts here, so `skills` mirrors them for the shared resolver. */
}

/** A catalog skill that carries the capabilities a leaf needs. */
export interface CarrierSkill {
  slug: string;
  capabilities: string[];
  /** True when the skill was authored for this project rather than shipped in the seed catalog. */
  projectScoped: boolean;
  /** The owning project id for a project-scoped skill; absent for seed catalog skills. */
  projectId?: string | null;
}

export type DispatchCapabilityOrder =
  | { action: "proceed"; reason: string }
  | { action: "route_to_seat"; target: DispatchSeat; reason: string }
  | { action: "extend_seat"; skillSlug: string; capabilities: string[]; reason: string }
  | { action: "author_capability"; missing: string[]; reason: string };

/**
 * What a leaf requires before a job is worth spending.
 *
 * A leaf that only observes needs no writing capability: a phase gate's verdict goes in the completion report, and
 * a reproduction reads the tree it was handed. Asking for `code.agent` on those would refuse work a governance seat
 * can perfectly well do — the mistake the removed assignee check made in the other direction (BOARD F-075).
 */
export function requiredCapabilitiesForJob(input: {
  readOnly: boolean;
  phaseGateOwesNoFiles: boolean;
}): string[] {
  if (input.readOnly || input.phaseGateOwesNoFiles) return [];
  return [WRITING_CAPABILITY];
}

/**
 * Decide what to do about the assignee's capabilities, before the job is queued.
 *
 * Pure, so the planner can ask at plan time what the release path asks at dispatch time, and so the four readings
 * are testable without a database.
 */
export function resolveDispatchCapability(input: {
  required: string[];
  assignee: DispatchSeat;
  seats: DispatchSeat[];
  carriers: CarrierSkill[];
  /** The project the leaf belongs to, so another project's scoped skill is never offered or assigned. */
  projectId?: string;
}): DispatchCapabilityOrder {
  const required = [...new Set(input.required.filter(Boolean))];
  if (required.length === 0) {
    return { action: "proceed", reason: "This leaf requires no capability beyond the floor every seat gets." };
  }

  const decision = resolveProvisioning({
    requiredSkills: required,
    focus: {
      agentId: input.assignee.agentId,
      slug: input.assignee.slug,
      skills: input.assignee.capabilities,
      inProject: true,
    },
    seats: input.seats.map((seat) => ({
      agentId: seat.agentId,
      slug: seat.slug,
      skills: seat.capabilities,
      inProject: Boolean(seat.inProject),
    })),
  });

  if (decision.action === "proceed") return { action: "proceed", reason: decision.reason };

  if (decision.action === "route_to_seat" && decision.target) {
    const target = input.seats.find((seat) => seat.agentId === decision.target?.agentId);
    if (target) {
      return {
        action: "route_to_seat",
        target,
        reason:
          `${target.slug} already carries ${required.join(", ")} and ${input.assignee.slug} does not. ` +
          "The leaf is released to that seat, which spends no capability authoring and keeps the project's memory.",
      };
    }
  }

  // `extend_seat`, and the `author_cargo` fallthrough, both come down to: is there a skill to hand this seat?
  const missing = decision.missing.length > 0 ? decision.missing : required;
  const eligibleCarriers = input.carriers.filter(
    (carrier) =>
      !carrier.projectScoped ||
      !carrier.projectId ||
      !input.projectId ||
      carrier.projectId === input.projectId,
  );
  const carrier = pickCarrier(missing, eligibleCarriers);
  if (carrier) {
    return {
      action: "extend_seat",
      skillSlug: carrier.slug,
      capabilities: carrier.capabilities,
      reason:
        `"${carrier.slug}"${carrier.projectScoped ? " (authored for this project)" : " (from the seed catalog)"} ` +
        `carries ${missing.join(", ")}, and ${input.assignee.slug} does not hold it. The skill is assigned to that ` +
        "seat rather than to a new one: extending a seat keeps the memory that seat already has.",
    };
  }

  return {
    action: "author_capability",
    missing,
    reason:
      `Nothing in the catalog carries ${missing.join(", ")}, and ${input.assignee.slug} holds ` +
      `${input.assignee.capabilities.length} skill(s) — none of them. No job was queued: a dispatch now would spend a ` +
      "full turn re-reading the checkout for a tool the seat does not have. Author the capability with `create_skill` " +
      "(project-scoped, so no other project inherits it) and assign it to this seat, or to a new seat under it; " +
      "`create_sub_agent` does that. Then release this leaf again.",
  };
}

/** The skill to hand over, preferring one authored for this project over a seed skill from another domain. */
function pickCarrier(missing: string[], carriers: CarrierSkill[]): CarrierSkill | undefined {
  const covering = carriers
    .map((carrier) => ({
      carrier,
      covers: missing.filter((capability) => carrier.capabilities.includes(capability)),
    }))
    .filter((entry) => entry.covers.length > 0)
    .sort(
      (a, b) =>
        b.covers.length - a.covers.length ||
        Number(b.carrier.projectScoped) - Number(a.carrier.projectScoped) ||
        a.carrier.slug.localeCompare(b.carrier.slug),
    );
  const best = covering[0];
  if (!best) return undefined;
  // A carrier must cover **all** of what is missing: half a capability is a job that still cannot finish.
  return best.covers.length === missing.length ? best.carrier : undefined;
}
