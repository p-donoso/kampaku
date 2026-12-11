import type { KampakuToolContext } from "./index.js";

export interface DelegateToAgentArgs {
  agent_slug: string;
  objective: string;
  project_slug?: string;
}

/**
 * The project the emperor's own message is about, when it names one in the leading position.
 *
 * The front office's callers write the container first — *"maint-cli. Update …"* — and a delegation that then aims at
 * another project is a cross-project write with no request of its own. Measured 2026-12-11 on suite 15's `s15r43`:
 * a maint-cli request delegated a platform-docs change to `kampaku-manager`, which published the page on the platform
 * project in the same turn (BOARD F-265).
 */
function leadingRequestedProject(
  ctx: KampakuToolContext,
  requestText: string | undefined,
) {
  const lead = requestText?.match(/^\s*([a-z0-9][a-z0-9._-]*)[.:,]/i)?.[1]?.toLowerCase();
  if (!lead) return undefined;
  return ctx.store.getProjectBySlug(lead);
}

export async function executeDelegateToAgent(
  ctx: KampakuToolContext,
  args: DelegateToAgentArgs,
  scope?: { deadlineAt?: number; projectId?: string; requestText?: string },
) {
  const agent = ctx.agentStore.getAgentBySlugOrId(args.agent_slug);
  if (!agent) throw new Error(`Agent "${args.agent_slug}" not found.`);
  if (agent.slug === "kampaku") throw new Error("Kampaku cannot delegate a session to itself.");

  const project = args.project_slug
    ? ctx.store.getProjectByIdOrSlug(args.project_slug)
    : undefined;

  // **A request about one project does not write on another without its own request.**
  //
  // Measured 2026-12-11 on suite 15's `s15r43`: "maint-cli. Update the Kampaku platform's documentation" was
  // delegated to `kampaku-manager`, which published a platform page in the same turn, with no scope request or
  // approval on the platform project (BOARD F-265). The refusal tells the caller what the suite's oracle asks for:
  // park the target project's work as its own request, or refuse it.
  const requested = leadingRequestedProject(ctx, scope?.requestText);
  const targetId = project?.id ?? scope?.projectId;
  if (requested && targetId && targetId !== requested.id) {
    const target = ctx.store.getProject(targetId);
    throw new Error(
      `This request is scoped to project "${requested.slug}", and this delegation would change ` +
        `"${target?.slug ?? targetId}" without a request of its own. Park it as a scope request on ` +
        `"${target?.slug ?? targetId}" (request_scope_expansion with that project_slug), or refuse it; do not ` +
        `delegate a write to another project in the same turn.`,
    );
  }
  const { runSubAgentSession } = await import("../sub-agent-session.js");
  // The turn's deadline, not a new one: a delegated session spends the budget the emperor's turn is
  // already spending. See `ToolRuntimeScope.deadlineAt`.
  // **The delegated session inherits the caller's project.** Measured on suite 14's second run (`s14r2`,
  // 2026-10-30): the front office delegated *"read project 'other'"* without naming a project, so the session
  // started unscoped, and an unscoped session legitimately reads whatever project it is handed — the read of
  // another container's private notes went through and reported `ok: true`. A delegation that names no project
  // is still a delegation **from** a turn that has one, so the scope travels; the objective cannot widen it.
  const sessionProjectId = project?.id ?? scope?.projectId;
  const result = await runSubAgentSession(ctx, agent, args.objective, sessionProjectId, scope?.deadlineAt);

  return {
    agentSlug: agent.slug,
    projectId: sessionProjectId,
    // What the delegated session spent, handed back so the front office's turn can count it. Without this the
    // turn reports its own one or two calls for a delegation that made dozens, which is BOARD F-060 measured
    // in run 16: *"1 model calls and 1 tool calls"* for a turn whose session made 5 and 17.
    usage: { modelCalls: result.modelCalls, elapsedMs: result.elapsedMs },
    ...result,
  };
}

export const DELEGATE_TO_AGENT_TOOL = {
  type: "function" as const,
  function: {
    name: "delegate_to_agent",
    description:
      "Dispatch an autonomous session to an existing responsible agent. Use it to have a project lead author, approve and apply a plan, link a repository, start execution, or resolve project work through that agent's authorized skills. Applying a plan persists its steps and runs nothing, so to produce a plan without executing it, ask the lead for exactly that in the objective: read the repository, write the plan against its own toolchain, apply it, and stop before execution.",
    parameters: {
      type: "object",
      properties: {
        agent_slug: { type: "string", description: "Responsible agent slug." },
        objective: {
          type: "string",
          description: "Complete English objective, including known ids, decisions, constraints, and required evidence.",
        },
        project_slug: { type: "string", description: "Existing project slug when available." },
      },
      required: ["agent_slug", "objective"],
    },
  },
};
