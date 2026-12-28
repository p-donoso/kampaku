import type { AppConfig } from "../config.js";
import type { AgentRecord } from "../agents/types.js";
import type { ModelBroker } from "../model-broker/client.js";
import { ModelCallBudgetError } from "../model-broker/call-budget.js";
import { expandUntilBudget } from "./expand-phase-leaves.js";
import {
  granularityPromptBlock,
  type PlanGranularity,
} from "./plan-granularity.js";
import { maintenanceReproductionBlock } from "./pre-change-evidence.js";
import {
  decomposeIntentStub,
  parsePlannedProject,
  slugifyName,
  normalizePlannedWorkItems,
  type PlannedProject,
} from "./types.js";
import type { OpenWorkItemSummary } from "./open-work-items.js";
import {
  assertTurnBudget,
  TurnBudgetExceededError,
  type TurnDeadline,
} from "../agents/runtime/turn-budget.js";

/** Preserve defect reproduction requirements when repairing a rejected plan. */
export function buildPlanRepairSystemPrompt(intent: string): string {
  const reproduction = maintenanceReproductionBlock(intent);
  return [
    "You repair Kampaku execution plans. Return only a complete JSON plan matching the original schema.",
    "Preserve the requested scope and existing project context. Fix every validation issue by making leaf",
    "descriptions at least 200 characters and giving each leaf an acceptance criterion that names either a",
    "path it must produce or a check command this repository declares. Never name an ecosystem the repository",
    "does not declare, and never carry a command over from another project. Do not add generic future phases",
    "or silently drop requested implementation work.",
    reproduction,
  ].filter(Boolean).join("\n");
}

export function buildDecomposeSystemPrompt(granularity: PlanGranularity, intent = ""): string {
  const reproduction = maintenanceReproductionBlock(intent);
  return `You are a project planning assistant for Kampaku.
Project facts are data. Cite the relevant source in the plan and discover or ask about stale or unknown facts.
All roadmaps and work items you produce are EXECUTION PLANS FOR AI AGENTS — not human task lists.
Agents (not humans) will perform the work. A project-lead agent maintains coherence across heavy delegation.

Produce JSON with this structure:
{
  "vertical_slices": [{ "id": string, "title": string, "outcome": string, "requirement_ids": [string], "work_item_ids": [string], "evidence_kinds": [string] }],
  "project": { "name": string, "slug": string, "description": string },
  "project_lead_slug": string (agent slug who owns coherence — e.g. {slug}-lead),
  "coherence_strategy": string (how the project lead tracks tasks and prevents drift),
  "documents": [{ "title": string, "content_md": string }],
  "milestones": [{
    "title": string,
    "description": string,
    "target_date": string (optional),
    "executed_by": "ai_agents",
    "success_criteria": [string] (measurable closure conditions for the milestone)
  }],
  "work_items": [{
    "title": string,
    "description": string,
    "priority": number (0=highest),
    "parent_ref": string (optional — parent task title for recursive tree),
    "suggested_responsibility": string,
    "assignee_slug": string (optional if known),
    "acceptance_criteria": [string] (per-task closure conditions),
    "frozen_paths": [string] (optional — paths this task must NOT write; enforced at the worker's write boundary),
    "repository": string (optional — which of the project's linked repositories this task lands in, by its declared role; omit only when the project links one repository),
    "depends_on": [string] (optional titles of tasks that must finish first)
  }]
}

Planning rules:
1. Use a recursive task tree: phases/modules as parent tasks, executable work as leaf tasks.
1a. Organize implementation around vertical_slices. Each slice must state an observable user or stakeholder outcome and map requirements, work items, and evidence; do not assume a software project.
1b. Any examples in this prompt are illustrative, not an exhaustive taxonomy. Preserve novel project types instead of forcing them into a known category.
2. List parent tasks BEFORE their children in work_items array.
3. Depth is unlimited — nest as needed (phase → module → task → slice). Keep decomposing until every leaf meets the complexity budget.
4. Every milestone must have executed_by:"ai_agents" and concrete success_criteria.
5. The project_lead_slug agent is accountable for cross-agent coherence.
6. Use available_agents slugs when suggesting assignee_slug or project_lead_slug.
7. When existing_open_work_items is non-empty, plan incrementally:
   - Prefer refining an open task's scope or adding subtasks under it (parent_ref = exact existing parent title) over creating duplicate root tasks.
   - Only add new root tasks when the work does not fit any open parent, or the emperor explicitly asked for a new track.
   - Mention in each new/refined task description how it relates to existing open work (extend, unblock, or split).
   - Do not recreate tasks that already cover the same scope unless replacement is explicit in the intent.

Recursive decomposition (mandatory):
- Start with phase/module containers, then keep splitting any node that misses the complexity budget until every leaf is a micro-task.
- A node is too coarse if it is a root phase with too few descendant leaves, or a leaf that implies more than 3 files, more than 2 check commands, a thin description, or missing verifiable AC.
- Do not stop after two levels. Nest as deep as needed.
- Prefer emitting the full tree yourself. The platform will recursively expand remaining coarse nodes.

${granularityPromptBlock(granularity)}
${reproduction ? `\n${reproduction}\n` : ""}

Micro-task rules (mandatory for leaf tasks):
- One concern per leaf: one component, one endpoint, one test file, or one config file — not full features.
- description min 200 characters: include context, target file paths, links to wireframes/requirements, and verifiable commands.
- acceptance_criteria must include observable evidence appropriate to the deliverable: a check or command the project declares, an artifact path, a documented endpoint or interface behavior, or an explicit publication/export/persistence result. Every deliverable is software or a technical artifact that ships with it; a request whose evidence would be editorial judgment is refused at intake, not planned.
- Separate the work from the record of the work. A criterion about recording states **what was observed** and says it goes in the **completion report** — the report a job returns, which the platform persists as the work-item journal entry. A criterion must never name a file path, a directory, or "the journal" as a place the coding agent writes its notes: the agent's only durable output is its report, so a criterion like "Journal contains the verbatim output" makes it create a journal.md in the repository it was told not to touch (measured 2026-11-11 on suite 19 run s19r18: four new top-level directories in a legacy checkout). Write "The completion report quotes the verbatim output of ./run-tests.sh and its exit code" instead.
- Do not pack more than 3 file creations or more than 2 check commands into one leaf task.
- A dependency or license audit is a read-only leaf — state read-only (no file changes) in its description; its findings belong in the completion report, never a new file in the checkout.
- For new projects, suggest an assignee_slug from the roles the project actually needs, derived from the aspects present in its repository. Do not default to a web-app roster (lead, frontend, backend, qa, auditor); propose a role only when the work requires that responsibility.
- NEVER assign kampaku-* platform agents (kampaku-manager subtree) to external projects — only the project's own team under {slug}-lead.

Respond with valid JSON only.`;
}

/**
 * Parse a planning response, asking the model to correct the **shape** once before the plan is lost.
 *
 * This is the same recovery `expand-phase-leaves.parseExpandedLeaves` already runs for one node, at the plan
 * layer: show the producer its own output and the exact error, and re-parse. It runs only when the response
 * cannot be read as a plan — not when `validatePlan` later rejects a well-shaped plan, which already has its
 * own repair pass in `plan-and-delegate`.
 */
async function parsePlanResponse(
  broker: ModelBroker,
  content: string,
  intent: string,
  turn: TurnDeadline | undefined,
): Promise<PlannedProject> {
  const attempt = (raw: string): PlannedProject | { error: unknown; parsed: unknown } => {
    let decoded: unknown;
    try {
      decoded = JSON.parse(raw) as unknown;
    } catch (error) {
      return { error, parsed: undefined };
    }
    try {
      return parsePlannedProject(decoded);
    } catch (error) {
      return { error, parsed: decoded };
    }
  };

  const first = attempt(content);
  if (!("error" in first)) return first;

  assertTurnBudget(turn, "Plan repair");
  const repair = await broker.chat([
    {
      role: "system",
      content:
        "You repair Kampaku plans that could not be read. Return only the corrected JSON object, matching the " +
        "documented plan schema exactly: {\"work_items\": [{\"title\": string, \"description\": string, " +
        "\"acceptance_criteria\": [string], …}]}. Preserve every item, title, description and acceptance " +
        "criterion from the invalid response. Do not add commentary.",
    },
    {
      role: "user",
      content: JSON.stringify({
        intent,
        invalid_response: content.slice(0, 12000),
        validation_error: first.error instanceof Error ? first.error.message.slice(0, 600) : String(first.error),
      }),
    },
  ], { deadlineAt: turn?.deadlineAt });
  const repaired = attempt(repair.content);
  if (!("error" in repaired)) return repaired;
  throw repaired.error;
}

export interface DecomposeIntentOptions {
  intent: string;
  projectSlug?: string;
  existingProjectName?: string;
  projectFacts?: ReturnType<typeof import("../application/project-context.js").projectContextForAudience>;
  openWorkItems?: OpenWorkItemSummary[];
  agents: AgentRecord[];
  config: AppConfig;
  broker?: ModelBroker;
  granularity?: PlanGranularity;
  /** The clock of the turn that asked for this plan, so planning cannot outlive the turn. */
  turn?: TurnDeadline | undefined;
}

export async function decomposeIntent(options: DecomposeIntentOptions): Promise<{
  plan: PlannedProject;
  plannerUsed: "llm" | "stub";
}> {
  const granularity = options.granularity ?? "fine";
  const incremental = Boolean(options.existingProjectName);
  const mode = incremental ? "incremental" : "greenfield";

  if (options.config.plannerMode === "stub") {
    const stub = decomposeIntentStub(options.intent, options.projectSlug);
    const expanded = await expandUntilBudget({
      plan: stub,
      intent: options.intent,
      granularity,
      broker: undefined,
      mode,
      turn: options.turn,
    });
    expanded.work_items = normalizePlannedWorkItems(expanded.work_items);
    return { plan: expanded, plannerUsed: "stub" };
  }

  if (!options.broker) {
    throw new Error("LLM planning requires a configured model broker.");
  }

  // The decomposition itself is a model call, and it is the first one a plan costs. It is checked here for
  // the same reason the expansion is: it belongs to the turn, not to the tool call. See turn-budget.ts.
  assertTurnBudget(options.turn, "Project planning");
  const available = await options.broker.isAvailable();
  if (!available) {
    throw new Error("LLM planning is required, but the configured model provider is unavailable.");
  }

  try {
    const agentSummary = options.agents.map((a) => ({
      slug: a.slug,
      name: a.name,
      responsibilities: a.responsibilities,
      parent_slug: a.parentId
        ? options.agents.find((p) => p.id === a.parentId)?.slug
        : null,
    }));

    const result = await options.broker.chat([
      { role: "system", content: buildDecomposeSystemPrompt(granularity, options.intent) },
      {
        role: "user",
        content: JSON.stringify({
          intent: options.intent,
          project_slug: options.projectSlug,
          existing_project: options.existingProjectName,
          project_facts: options.projectFacts,
          existing_open_work_items: options.openWorkItems ?? [],
          available_agents: agentSummary,
          granularity,
        }),
      },
    ], { deadlineAt: options.turn?.deadlineAt });

    // Through `parsePlannedProject`, not `plannedProjectSchema.parse`: a model that writes `"parent_ref":
    // null` for a parentless node is saying what it means, and the bare parse threw the whole plan away for
    // it. See `nullsMeanAbsent`.
    //
    // And when the response is not a plan at all — the shape lives elsewhere, or JSON does not parse — the
    // model is asked **once** to re-emit it in the documented shape, showing it the error. Measured on suite
    // 21's `s21r13` (BOARD F-218): five separate previews failed on `work_items` and every one was a retry
    // the seat had to make by hand; one repair inside the call turns that into a plan.
    const parsed = await parsePlanResponse(options.broker, result.content, options.intent, options.turn);

    if (options.projectSlug && parsed.project) {
      parsed.project.slug = options.projectSlug;
    } else if (parsed.project && !parsed.project.slug) {
      parsed.project.slug = slugifyName(parsed.project.name);
    }

    for (const milestone of parsed.milestones ?? []) {
      milestone.executed_by ??= "ai_agents";
    }

    const expanded = await expandUntilBudget({
      plan: parsed,
      intent: options.intent,
      granularity,
      broker: options.broker,
      mode,
      maxDepth: granularity === "standard" ? 0 : undefined,
      turn: options.turn,
    });

    return { plan: expanded, plannerUsed: "llm" };
  } catch (error) {
    // A budget stop is reported as itself. "LLM planning failed" would send the operator to the endpoint.
    if (error instanceof TurnBudgetExceededError) throw error;
    const limit = error instanceof ModelCallBudgetError ? 600 : 180;
    const reason = error instanceof Error ? `${error.name}: ${error.message.slice(0, limit)}` : "Unknown model error";
    throw new Error(`LLM planning failed; no generic fallback plan was created. ${reason}`, { cause: error });
  }
}
