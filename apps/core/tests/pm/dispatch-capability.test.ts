import { describe, expect, it } from "vitest";
import {
  requiredCapabilitiesForJob,
  resolveDispatchCapability,
  WRITING_CAPABILITY,
  type CarrierSkill,
  type DispatchSeat,
} from "../../src/application/pm/dispatch-capability.js";

/**
 * `s21r3`, as a rule. A four-leaf plan for one regex was released to a project lead holding eighteen skills and none
 * of them carrying `code.agent`; two jobs each spent a 24-call budget re-reading the checkout for a tool the seat does
 * not hold and expired with nothing landed. The seat that unblocked it — authored in one turn — is what the release
 * path should have produced before queuing anything.
 */
describe("dispatch capability", () => {
  const lead: DispatchSeat = {
    agentId: "a-lead",
    slug: "maint-cli-lead",
    skills: ["workflow.filesystem", "system.delegation"],
    capabilities: ["workflow.filesystem", "system.delegation"],
    inProject: true,
  };
  const fixer: DispatchSeat = {
    agentId: "a-fixer",
    slug: "maint-cli-fixer",
    skills: ["code.agent", "workflow.filesystem"],
    capabilities: ["code.agent", "workflow.filesystem"],
    inProject: true,
  };
  const nodeSkill: CarrierSkill = { slug: "node-cli-implementation", capabilities: ["code.agent"], projectScoped: true };
  const unrelatedSkill: CarrierSkill = { slug: "docs-writer", capabilities: ["workflow.wiki"], projectScoped: false };

  it("asks for nothing on a leaf that only observes", () => {
    // A phase gate's verdict goes in the completion report and a reproduction reads the tree it was handed, so
    // neither needs a writing capability — refusing them would be the old assignee check's mistake in reverse.
    expect(requiredCapabilitiesForJob({ readOnly: true, phaseGateOwesNoFiles: false })).toEqual([]);
    expect(requiredCapabilitiesForJob({ readOnly: false, phaseGateOwesNoFiles: true })).toEqual([]);
    expect(requiredCapabilitiesForJob({ readOnly: false, phaseGateOwesNoFiles: false })).toEqual([WRITING_CAPABILITY]);
  });

  it("proceeds when the assignee already carries what the job needs", () => {
    const order = resolveDispatchCapability({ required: [WRITING_CAPABILITY], assignee: fixer, seats: [lead, fixer], carriers: [nodeSkill] });
    expect(order.action).toBe("proceed");
  });

  it("routes the leaf to a seat that carries it rather than teaching the lead", () => {
    const order = resolveDispatchCapability({ required: [WRITING_CAPABILITY], assignee: lead, seats: [lead, fixer], carriers: [nodeSkill] });
    expect(order.action).toBe("route_to_seat");
    expect(order.action === "route_to_seat" && order.target.slug).toBe("maint-cli-fixer");
    expect(order.action === "route_to_seat" && order.reason).toMatch(/keeps the project's memory/);
  });

  it("extends the assignee with a catalog skill when no other seat carries it", () => {
    const order = resolveDispatchCapability({
      required: [WRITING_CAPABILITY],
      assignee: lead,
      seats: [lead],
      carriers: [unrelatedSkill, nodeSkill],
    });
    expect(order.action).toBe("extend_seat");
    expect(order.action === "extend_seat" && order.skillSlug).toBe("node-cli-implementation");
    // Extending a seat is the whole point: a new seat arrives with no memory of the repository.
    expect(order.action === "extend_seat" && order.reason).toMatch(/keeps the memory that seat already has/);
  });

  it("stops before queuing a job when nothing in the catalog carries it, and says what to author", () => {
    const order = resolveDispatchCapability({
      required: [WRITING_CAPABILITY],
      assignee: lead,
      seats: [lead],
      carriers: [unrelatedSkill],
    });
    expect(order.action).toBe("author_capability");
    if (order.action !== "author_capability") throw new Error("expected author_capability");
    expect(order.missing).toEqual(["code.agent"]);
    expect(order.reason).toMatch(/No job was queued/);
    expect(order.reason).toMatch(/create_skill/);
    // The sentence a model reads has to name the gap in capabilities the operator can act on, not a slug guess.
    expect(order.reason).toMatch(/code\.agent/);
  });

  it("never hands a seat a skill scoped to a different project", () => {
    // Suite 25 beat 8 s25r43: dispatching ledgerbox-lead picked svc-cli's project-scoped nodejs-dev skill
    // (code.agent) over the seed rust-dev skill, then assignSkill refused the cross-project assignment.
    const foreignProjectSkill: CarrierSkill = {
      slug: "nodejs-dev",
      capabilities: ["code.agent", "nodejs.npm"],
      projectScoped: true,
      projectId: "svc-cli-project",
    };
    const seedRust: CarrierSkill = { slug: "rust-dev", capabilities: ["code.agent"], projectScoped: false };
    const order = resolveDispatchCapability({
      required: [WRITING_CAPABILITY],
      assignee: lead,
      seats: [lead],
      carriers: [foreignProjectSkill, seedRust],
      projectId: "ledgerbox-project",
    });
    expect(order.action).toBe("extend_seat");
    expect(order.action === "extend_seat" && order.skillSlug).toBe("rust-dev");
  });

  it("does not accept a skill that covers only half of what is missing", () => {
    const halfSkill: CarrierSkill = { slug: "half", capabilities: ["code.agent"], projectScoped: true };
    const order = resolveDispatchCapability({
      required: ["code.agent", "workflow.wiki"],
      assignee: { ...lead, capabilities: [], skills: [] },
      seats: [{ ...lead, capabilities: [], skills: [] }],
      carriers: [halfSkill],
    });
    // Half a capability is a job that still cannot finish, so it is not a carrier.
    expect(order.action).toBe("author_capability");
  });
});
