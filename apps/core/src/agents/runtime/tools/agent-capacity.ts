import { resolveProvisioning, type SeatCapability } from "../../../application/pm/capability-provisioning.js";
import type { KampakuToolContext } from "./index.js";

export interface GetAgentCapacityArgs {
  agent_slug: string;
  include_subordinates?: boolean;
  capacity_limit?: number;
  required_skills?: string[];
}

export function executeGetAgentCapacity(ctx: KampakuToolContext, args: GetAgentCapacityArgs) {
  const agent = ctx.agentStore.getAgentBySlugOrId(args.agent_slug);
  if (!agent) throw new Error(`Agent "${args.agent_slug}" not found.`);
  const limit = args.capacity_limit ?? 2;
  const scope = new Set([agent.id]);
  if (args.include_subordinates !== false) {
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of ctx.agentStore.listAllAgents()) {
        if (candidate.parentId && scope.has(candidate.parentId) && !scope.has(candidate.id)) {
          scope.add(candidate.id);
          changed = true;
        }
      }
    }
  }
  const items = ctx.pmStore.listAllWorkItems().filter((item) => item.assigneeAgentId && scope.has(item.assigneeAgentId));
  const activeItems = items.filter((item) => item.status === "in_progress");
  const active = activeItems.length;
  const pending = items.filter((item) => item.status === "todo" || item.status === "backlog").length;
  const activeJobs = activeItems.filter((item) => {
    if (!item.jobId) return false;
    const job = ctx.store.getJob(item.jobId);
    return job?.status === "queued" || job?.status === "leased" || job?.status === "running";
  }).length;
  const loadPoints = activeItems.reduce((sum, item) => sum + 1 + (item.complexity?.filesUsed ?? 0) / 3 + (item.complexity?.scriptsUsed ?? 0) / 2, 0);
  const capacityPoints = Math.max(1, limit * scope.size);
  const utilization = Math.min(100, Math.round((loadPoints / capacityPoints) * 100));
  const requiredSkills = args.required_skills ?? [];
  const assignedSkills = ctx.skillStore?.listAgentSkills(agent.id) ?? [];
  const missingSkills = requiredSkills.filter((skill) => !assignedSkills.includes(skill));
  /**
   * **Capability and capacity are two readings, not one verdict.**
   *
   * Measured 2026-12-02 on eval suite 21's run `s21r3`: this tool answered `missingSkills` plus
   * `status: saturated` plus *"do not assign until required skills are available"*. All true, and useless — the
   * front office had no way to tell whether to wait, hire or re-scope, spent two 24-call jobs finding out, and then
   * asked the emperor to author a skill. He said yes and the seat took one turn to build, which is the answer the
   * tool should have produced. `provisioning` is that answer: extend a seat, route to one that already covers the
   * gap, or author a cargo — the last being the only reading that is the operator's call.
   */
  const seats: SeatCapability[] = ctx.agentStore.listAllAgents().flatMap((candidate) => {
    const skills = ctx.skillStore?.listAgentSkills(candidate.id);
    if (!skills) return [];
    return [
      {
        agentId: candidate.id,
        slug: candidate.slug,
        skills,
        inProject: items.some((item) => item.assigneeAgentId === candidate.id),
      },
    ];
  });
  const provisioning = resolveProvisioning({
    requiredSkills,
    focus: { agentId: agent.id, slug: agent.slug, skills: assignedSkills, inProject: true },
    seats: seats.some((seat) => seat.agentId === agent.id)
      ? seats
      : [...seats, { agentId: agent.id, slug: agent.slug, skills: assignedSkills, inProject: true }],
  });
  const capabilityStatus = provisioning.missing.length === 0 ? "covered" : "gap";
  return {
    agentSlug: agent.slug,
    includeSubordinates: args.include_subordinates !== false,
    activeWorkItems: active,
    activeJobs,
    pendingWorkItems: pending,
    loadPoints: Math.round(loadPoints * 100) / 100,
    capacityLimit: capacityPoints,
    utilizationPercent: utilization,
    requiredSkills,
    missingSkills,
    /** `covered` or `gap`: can anyone here do this work at all. Independent of `status`. */
    capabilityStatus,
    /** What to do about a gap: proceed, route to a seat that covers it, extend one, or author a cargo. */
    provisioning,
    /** Is the seat free. Says nothing about whether it can do the work. */
    status: utilization >= 100 ? "saturated" : utilization >= 75 ? "near_capacity" : "available",
    recommendation:
      provisioning.action === "proceed"
        ? utilization >= 100
          ? "Do not assign new work without reprioritizing or delegating."
          : "Review skills, priority, and current work before assigning."
        : provisioning.reason,
  };
}

export const GET_AGENT_CAPACITY_TOOL = {
  type: "function" as const,
  function: { name: "get_agent_capacity", description: "Inspect assigned work, utilization, and capacity status before assigning new work. Reports capability (can this seat do the work, and what to build if it cannot) separately from capacity (is it free).", parameters: { type: "object", properties: {
    agent_slug: { type: "string" }, include_subordinates: { type: "boolean" }, capacity_limit: { type: "integer", minimum: 1 }, required_skills: { type: "array", items: { type: "string" } },
  }, required: ["agent_slug"] } },
};
