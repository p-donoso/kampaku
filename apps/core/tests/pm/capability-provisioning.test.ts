import { describe, expect, it } from "vitest";
import { resolveProvisioning } from "../../src/application/pm/capability-provisioning.js";

/**
 * `s21r3`, as a rule. The project's only seat held governance skills and no implementation capability;
 * `get_agent_capacity` said `missingSkills: code-implementation, testing, bug-fix` and
 * `status: saturated`, and its recommendation was *"do not assign"*. Two jobs each burned 24 model calls and
 * wrote nothing. The seat that unblocked it — one cargo, authored in one turn — is what the answer should have
 * been, and these cases lock the four shapes that answer can take.
 */
describe("capability provisioning", () => {
  const lead = {
    agentId: "a-lead",
    slug: "maint-cli-lead",
    skills: ["system-delegation", "system-plan-quality", "docs-writer", "workflow-blockers"],
    inProject: true,
  };

  it("proceeds when the seat already holds everything the work needs", () => {
    const order = resolveProvisioning({
      requiredSkills: ["docs-writer"],
      focus: lead,
      seats: [lead],
    });
    expect(order.action).toBe("proceed");
    expect(order.missing).toEqual([]);
    expect(order.operatorDecisionRequired).toBe(false);
  });

  it("routes to a seat that already covers the gap instead of building anything", () => {
    const fixer = {
      agentId: "a-fixer",
      slug: "maint-cli-fixer",
      skills: ["code-implementation", "testing", "bug-fix"],
      inProject: true,
    };
    const order = resolveProvisioning({
      requiredSkills: ["code-implementation", "testing", "bug-fix"],
      focus: lead,
      seats: [lead, fixer],
    });
    expect(order.action).toBe("route_to_seat");
    expect(order.target?.slug).toBe("maint-cli-fixer");
    expect(order.missing).toEqual([]);
    expect(order.operatorDecisionRequired).toBe(false);
  });

  it("extends the seat that holds most of the gap, and says so rather than forking", () => {
    const qa = { agentId: "a-qa", slug: "maint-cli-qa", skills: ["qa-testing", "testing"], inProject: true };
    const order = resolveProvisioning({
      requiredSkills: ["code-implementation", "testing", "bug-fix"],
      focus: lead,
      seats: [lead, qa],
    });
    expect(order.action).toBe("extend_seat");
    expect(order.target?.slug).toBe("maint-cli-qa");
    expect(order.skills).toEqual(["code-implementation", "bug-fix"]);
    expect(order.operatorDecisionRequired).toBe(false);
    // The reason has to carry the argument, because the reader is a model deciding what to do next.
    expect(order.reason).toMatch(/keeps the project's memory/i);
  });

  it("asks for a cargo only when no seat holds any of it", () => {
    const order = resolveProvisioning({
      requiredSkills: ["code-implementation", "testing", "bug-fix"],
      focus: lead,
      seats: [lead, { agentId: "a-docs", slug: "docs-writer-1", skills: ["docs-writer"] }],
    });
    expect(order.action).toBe("author_cargo");
    expect(order.skills).toEqual(["code-implementation", "testing", "bug-fix"]);
    expect(order.operatorDecisionRequired).toBe(true);
    // Never a refusal: the four actions are the whole vocabulary, and none of them means "stop".
    expect(order.reason).toMatch(/new archetype/i);
  });

  it("prefers a seat with the project's memory when coverage ties", () => {
    const order = resolveProvisioning({
      requiredSkills: ["code-implementation"],
      focus: lead,
      seats: [
        { agentId: "a-new", slug: "a-fresh-fixer", skills: ["code-implementation"], inProject: false },
        { agentId: "a-known", slug: "z-known-fixer", skills: ["code-implementation"], inProject: true },
      ],
    });
    expect(order.action).toBe("route_to_seat");
    expect(order.target?.slug).toBe("z-known-fixer");
  });
});
