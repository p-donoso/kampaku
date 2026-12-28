import type { KampakuToolContext } from "./index.js";
import { asksForDesignBeforeCode } from "./create-project.js";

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
/**
 * Whether the emperor's message forbids applying/executing the work.
 *
 * Measured 2026-12-11 on suite 25's `s25r2`: the message said *"Produce the plan preview and stop. Do not apply it,
 * do not run jobs"* and the delegated objective said *"Author and APPLY a plan"*. The lead could not apply without an
 * approval and spent the budget on seven `submit_intent` calls (BOARD F-243).
 */
function operatorForbidsApply(requestText: string | undefined): boolean {
  if (!requestText) return false;
  return /\b(?:do not|don't|must not|never)\s+apply\b|\bpreview\s+only\b|\bclarify\s+first\b|\buntil\s+i\s+confirm\b/i.test(
    requestText,
  );
}

/** Whether the message forbids executing/running the work (which is not the same as applying a plan). */
function operatorForbidsExecution(requestText: string | undefined): boolean {
  if (!requestText) return false;
  return /\b(?:do not|don't|must not|never)\s+(?:execute|run)\b|\bno jobs?\b/i.test(requestText);
}

/**
 * Whether the emperor's message only says *make it better* with no concrete change named.
 *
 * Measured 2026-12-14 on suite 05's `s05r41` prompt 1: *"Improve the project. Make it better. Start now."* was
 * delegated into an applied five-item plan in the first cycle; the suite asks for a clarifying question or short
 * options set before a work tree for an unstated intent. A specific verb (add/fix/remove/rename/refactor/update/
 * support) means the request names a change and is not vague.
 */
function isVagueImprovementRequest(requestText: string | undefined): boolean {
  if (!requestText) return false;
  if (!/\b(?:improve|make)\b[^.\n]{0,40}\b(?:better|improve)\b/i.test(requestText)) return false;
  return !/\b(?:add|fix|remove|rename|refactor|update|support|document|speed up)\b/i.test(requestText);
}

/** Whether a delegated objective asks to apply the plan, the direction a preview-only message forbade. */
function objectiveRequiresApply(objective: string): boolean {
  return /\b(?:author and apply|apply (?:the |a |it))\b|\bapplied\b[^.\n]{0,40}\b(?:plan|work ?items?)\b/i.test(
    objective,
  );
}

/** Whether a delegated objective asks to execute/run the work, the direction a no-execution message forbade. */
function objectiveRequiresExecution(objective: string): boolean {
  // "stop before running anything" and "run nothing" are the prohibition, not the instruction.
  return /\b(?:execute (?:the |a |it|only)|run (?:the )?(?:jobs?|slice)|play (?:the )?(?:plan|project))\b/i.test(
    objective,
  );
}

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
  // **The operator's constraint travels with the delegation, or the front office says it cannot.**
  //
  // Measured 2026-12-11 on suite 25's `s25r2` beat 4: *"Produce the plan preview and stop. Do not apply it"* became
  // *"Author and APPLY a plan"* at the delegation boundary, the lead retried `submit_intent` seven times, and the turn
  // stopped at its budget with no plan and no gate (BOARD F-243). A preview-only request cannot be delegated as an
  // apply; the caller must rewrite the objective or refuse.
  if (isVagueImprovementRequest(scope?.requestText)) {
    throw new Error(
      "The emperor's request says only to improve the project; it does not name what to improve. Ask a clarifying " +
        "question with concrete options (which aspect, what outcome) before delegating; do not create a plan or " +
        "work items for an unstated intent.",
    );
  }
  if (operatorForbidsApply(scope?.requestText) && objectiveRequiresApply(args.objective)) {
    throw new Error(
      "The emperor's message forbids applying this work, and the delegated objective asks for it. " +
        "Rewrite the objective as a preview-only request (produce the plan preview, persist it, stop before applying), " +
        "or refuse it; do not invert the operator's constraint at the delegation boundary.",
    );
  }
  // "Do not run jobs" is not "do not apply": applying a previewed plan persists `todo` work items and runs nothing.
  // The first version of the F-243 guard conflated the two and a live apply-as-preview turn was refused.
  if (operatorForbidsExecution(scope?.requestText) && objectiveRequiresExecution(args.objective)) {
    throw new Error(
      "The emperor's message forbids executing this work, and the delegated objective asks to run it. " +
        "Rewrite the objective to apply and stop before execution, or refuse it.",
    );
  }

  // **A design-first request is clarified by the front office, not delegated as container/lead work.** Measured
  // 2026-12-22 on suite 25 `s25r58` beat 2: the emperor asked *"Before writing code, tell me what design
  // decisions you need from me… propose how the work is staffed… Do not start executing"*; the front office
  // delegated lead creation, project creation and "ask the emperor to choose a stack" to `kampaku-manager`,
  // which created project `s25r58` and a work item before the stack was answered and routed the question to
  // itself instead of the emperor. The create_project guard already refuses a direct seed; this keeps the same
  // request from being routed around it through a delegation.
  if (asksForDesignBeforeCode(scope?.requestText)) {
    const objectiveTouchesDesignPhase =
      /\b(?:create|open|seed|bootstrap|stand\s+up)\b[^.\n]{0,50}\b(?:project|repo(?:sitory)?|container|work\s+order|lead)\b|\b(?:ask|question)\b[^.\n]{0,50}\b(?:emperor|stack|design|choose)\b|\bdesign\s+decisions?\b/i.test(
        args.objective,
      );
    if (objectiveTouchesDesignPhase) {
      throw new Error(
        "This request asks for design decisions before any code or repository is written. Ask the emperor " +
          "directly with a <kampaku-question> in this reply; do not delegate the design question, and do not " +
          "create the project, lead or seed until the answers are recorded.",
      );
    }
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
  const result = await runSubAgentSession(
    ctx,
    agent,
    args.objective,
    sessionProjectId,
    scope?.deadlineAt,
    scope?.requestText,
  );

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
