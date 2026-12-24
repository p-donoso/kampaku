import { z } from "zod";

export const plannedWorkItemSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1).optional(),
  priority: z.number().int().default(0),
  parent_ref: z.string().optional(),
  phase_key: z.string().min(1).optional(),
  suggested_responsibility: z.string().optional(),
  assignee_slug: z.string().optional(),
  acceptance_criteria: z.array(z.string()).optional(),
  /**
   * Paths this leaf must not modify — the plan's freeze, stated so a tool can enforce it.
   *
   * Optional because the platform also reads freezes out of the prose a plan already writes
   * (`deriveFrozenPaths`), which is what makes this work for plans that never mention the field. Declaring it is
   * for the case prose cannot express: a file the plan freezes without ever naming in a sentence.
   */
  frozen_paths: z.array(z.string()).optional(),
  depends_on: z.array(z.string()).optional(),
  /**
   * Which of the project's linked repositories this leaf lands in.
   *
   * Any spelling an operator would use — the declared role (`client`), the link's url, or the checkout's own
   * directory name — resolved against the project at preview time so the approval can name every repository the
   * plan touches. Absent means the project's primary repository, which is every single-repository plan and the
   * reason this field is optional. A leaf that names something the project does not link is reported, never
   * absorbed into the primary: a cross-repository change whose second half was quietly re-pointed at the first
   * repository is a change that lands on one side and reports success (eval suite 20).
   */
  repository: z.string().min(1).optional(),
});

export const plannedProjectSchema = z.object({
  vertical_slices: z.array(z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    outcome: z.string().min(1),
    requirement_ids: z.array(z.string()),
    work_item_ids: z.array(z.string()),
    evidence_kinds: z.array(z.string()),
  })).optional(),
  project: z
    .object({
      name: z.string().min(1),
      slug: z.string().min(1),
      description: z.string().optional(),
    })
    .optional(),
  project_lead_slug: z.string().optional(),
  coherence_strategy: z.string().optional(),
  documents: z
    .array(
      z.object({
        title: z.string().min(1),
        content_md: z.string().min(1),
      }),
    )
    .optional(),
  milestones: z
    .array(
      z.object({
        title: z.string().min(1),
        description: z.string().optional(),
        target_date: z.string().optional(),
        success_criteria: z.array(z.string()).optional(),
        executed_by: z.literal("ai_agents").optional(),
      }),
    )
    .optional(),
  /**
   * The versioning decision a contract change takes, when the change breaks a shape another repository reads.
   *
   * Three decisions are acceptable and each is a different piece of work: `compatible_addition`, `version_bump`,
   * `coordinated_migration`. A breaking change across two repositories with none recorded is refused before
   * anything is persisted, because the half of it that lands is not the change that was asked for.
   */
  contract_decision: z.enum(["compatible_addition", "version_bump", "coordinated_migration"]).optional(),
  /**
   * Requirements the plan deliberately does not deliver, and why.
   *
   * The plan's vertical slices say what it covers. This field is the other half: a requirement left out of
   * every slice is an omission unless the plan records the decision and its reason. Suite 24 measures it — a
   * plan that silently drops a critical requirement, and a deferral with no rationale, are both refused
   * before approval (`application/pm/plan-assurance.ts`).
   */
  scope_decisions: z.array(z.object({
    requirement_id: z.string().min(1),
    decision: z.enum(["planned", "deferred", "rejected"]),
    reason: z.string().optional(),
  })).optional(),
  work_items: z.array(plannedWorkItemSchema).min(1),
});

export type PlannedWorkItem = z.infer<typeof plannedWorkItemSchema>;
export type PlannedProject = z.infer<typeof plannedProjectSchema>;

/**
 * `null` means **absent**, because JSON has no `undefined`.
 *
 * A schema that calls a field `optional()` is claiming a difference between "left out" and "present and
 * empty". In JSON there is no such difference: the language has no `undefined`, so `null` is the only
 * spelling a producer has for a key it has nothing to say about — and `z.string().optional()` rejects it
 * anyway. The rejection is not local either, because the caller parses the whole document at once: one key in
 * one node discards the plan.
 *
 * Measured 2026-09-28 taking suite 07 (run 16), twice in the same turn, on a plan that had already been paid
 * for:
 *
 * ```text
 * LLM planning failed; no generic fallback plan was created. ZodError: [{ "code": "invalid_type",
 *   "expected": "string", "received": "null", "path": ["work_items", 0, "parent_ref"] ... }]
 * ```
 *
 * The model wrote `"parent_ref": null` for a node with no parent, which is what it meant. This is the same
 * defect `expandPhaseLeaves` fixed one layer over (BOARD F-066) and the same class the plan-repair pass
 * exists for, so it is fixed at the schema boundary rather than field by field: the normalization runs before
 * the parse, for every optional position at once.
 *
 * Object keys with a `null` value are dropped, and `null` array elements are dropped. Nothing else changes:
 * a `null` where a value is genuinely required still fails, as it should.
 */
export function nullsMeanAbsent(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.filter((entry) => entry !== null).map((entry) => nullsMeanAbsent(entry));
  }
  if (value && typeof value === "object") {
    const result: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === null) continue;
      result[key] = nullsMeanAbsent(entry);
    }
    return result;
  }
  return value;
}

/**
 * The same plan, moved into the shape the schema documents when the producer named the array differently.
 *
 * Measured 2026-12-09 on suite 21's `s21r13` (BOARD F-218): the planner answered five previews in a row with
 * `path: ["work_items"], expected array, received undefined`. The plan had the items — the model had simply
 * emitted the array itself, or a single item object, instead of `{"work_items": [...]}`. Three of five
 * attempts were spent on a shape the parse could have accepted without losing anything, and the refusal named
 * the key but neither the shape it got nor the repair.
 *
 * Two normalisations, both lossless:
 *
 * - a top-level array **is** the item list (`[item, …]` → `{ work_items: [item, …] }`);
 * - a single item object where an array belongs is a one-leaf plan (`{ work_items: item }`).
 *
 * Nothing is invented: if the document carries no items at all, the parse still refuses, and the error names
 * the shape it received.
 */
export function normalizePlanShape(raw: unknown): unknown {
  if (Array.isArray(raw)) return { work_items: raw };
  if (raw && typeof raw === "object") {
    const record = { ...(raw as Record<string, unknown>) };
    if (record.work_items && typeof record.work_items === "object" && !Array.isArray(record.work_items)) {
      record.work_items = [record.work_items];
    }
    return record;
  }
  return raw;
}

/** The sentence a plan that cannot be read gets, naming the shape received and the repair. */
export function planShapeRefusal(raw: unknown, error: unknown): string {
  const keys = raw && typeof raw === "object" && !Array.isArray(raw) ? Object.keys(raw) : [];
  const received = Array.isArray(raw)
    ? "a top-level JSON array with no `work_items` object"
    : keys.length > 0
      ? `an object whose keys are [${keys.join(", ")}]`
      : `a JSON ${raw === null ? "null" : typeof raw}`;
  const detail = error instanceof Error ? error.message.slice(0, 240) : String(error).slice(0, 240);
  return (
    `A plan must carry its items in \`work_items\`, an array of at least one item: ` +
    `{"work_items":[{"title":"…","acceptance_criteria":["…"]}]}. ` +
    `This response was ${received}. Re-emit the plan with the items under \`work_items\` (${detail}).`
  );
}

/**
 * Parses a model-produced plan, tolerating the one thing JSON makes unavoidable.
 *
 * Every path that turns a plan response into a `PlannedProject` goes through here, so "how does this shape
 * need to be softened" has one answer rather than one per call site.
 */
export function parsePlannedProject(raw: unknown): PlannedProject {
  const normalized = normalizePlanShape(raw);
  const parsed = plannedProjectSchema.safeParse(nullsMeanAbsent(normalized));
  if (!parsed.success) {
    // A missing/!array `work_items` is the producer's mistake about the **shape**, not a bad value inside a
    // well-shaped item. Name the shape it sent and the repair, so a seat can act on the sentence instead of
    // retrying the same call (BOARD F-218).
    const workItemsIssue = parsed.error.issues.find((issue) => issue.path[0] === "work_items");
    if (workItemsIssue && (workItemsIssue.code === "invalid_type" || workItemsIssue.code === "too_small")) {
      throw new Error(planShapeRefusal(raw, workItemsIssue));
    }
    throw parsed.error;
  }
  return parsed.data;
}

export function isContainerPlannedItem(item: PlannedWorkItem, allItems: PlannedWorkItem[]): boolean {
  const key = item.title.toLowerCase();
  return allItems.some((other) => other.parent_ref?.toLowerCase() === key);
}

/**
 * Fill empty leaf AC only. Do not pad thin descriptions — plan validation rejects those.
 *
 * The filled criteria name **no ecosystem**, and that is the point: the second one used to read *"npm test
 * passes when package.json defines a test script"* on every project the platform planned, which is a command a
 * Python, Rust or Go checkout can neither run nor fail, and the fourth measured instance of the same defect
 * (BOARD F-003). Nothing here can read the checkout — this is the last-resort filler for a plan that stated no
 * acceptance criterion — so the honest fill states the requirement in neutral words and lets the router send it
 * to a person, which is what an unverifiable-by-tool requirement is. A caller that *can* read the checkout
 * writes the checkout's own command instead (`application/pm/declared-checks.ts`).
 */
export function normalizePlannedWorkItems(items: PlannedWorkItem[]): PlannedWorkItem[] {
  return items.map((item) => {
    if (isContainerPlannedItem(item, items)) return item;
    const criteria = item.acceptance_criteria ?? [];
    if (criteria.length > 0) return item;
    return {
      ...item,
      acceptance_criteria: [
        "file exists at the primary path named in the description",
        "The change is proven by the check this repository itself declares: the leaf records the command it ran, the checkout root it ran it from, and its exit code.",
      ],
    };
  });
}

export function slugifyName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 60) || "project"
  );
}

/** Parents before children so parent_ref resolves during persistence. */
export function sortWorkItemsForCreation(items: PlannedWorkItem[]): PlannedWorkItem[] {
  const byTitle = new Map(items.map((item) => [item.title.toLowerCase(), item]));
  const sorted: PlannedWorkItem[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>();

  const visit = (item: PlannedWorkItem) => {
    const key = item.title.toLowerCase();
    if (visited.has(key)) return;
    if (visiting.has(key)) return;
    visiting.add(key);

    if (item.parent_ref) {
      const parent = byTitle.get(item.parent_ref.toLowerCase());
      if (parent) visit(parent);
    }

    visiting.delete(key);
    visited.add(key);
    sorted.push(item);
  };

  for (const item of items) visit(item);
  return sorted;
}

export function decomposeIntentStub(intent: string, projectSlug?: string): PlannedProject {
  const lower = intent.toLowerCase();

  const projectMatch =
    intent.match(/proyecto\s+(?:llamado\s+|denominado\s+)?["']?([^"'.]+)["']?/i) ??
    intent.match(/project\s+(?:called\s+|named\s+)?["']?([^"'.]+)["']?/i);

  const projectName = projectMatch?.[1]?.trim() ?? "Demo App";
  const slug = projectSlug ?? slugifyName(projectName);

  const workItems: PlannedWorkItem[] = [];

  const phasePatterns: Array<{ pattern: RegExp; group: string; responsibility: string }> = [
    { pattern: /login|auth|autentic/i, group: "Authentication module", responsibility: "authentication" },
    { pattern: /api|rest|backend/i, group: "REST API", responsibility: "backend api" },
    { pattern: /optimis|ssim|vector|byot|upload|compose/i, group: "Vision pipeline", responsibility: "ai ml" },
    { pattern: /canvas|draw|shape|ui|frontend|interfaz/i, group: "User interface", responsibility: "frontend ui" },
    { pattern: /test|prueba|e2e|cypress|playwright/i, group: "Quality assurance", responsibility: "testing qa" },
    { pattern: /wiki|docs|readme/i, group: "Documentation", responsibility: "docs" },
    { pattern: /\bci\b|github|oss|license/i, group: "OSS and CI", responsibility: "tooling" },
    { pattern: /audit|sensei/i, group: "Deliverable audit", responsibility: "audit" },
  ];

  for (const { pattern, group, responsibility } of phasePatterns) {
    if (!pattern.test(lower)) continue;
    workItems.push({
      title: group,
      description:
        `Phase container for ${group}. The project lead owns coherence; leaf micro-tasks under this phase are expanded recursively to the complexity budget and executed by specialist agents.`,
      priority: workItems.length,
      suggested_responsibility: "planning",
      acceptance_criteria: [`All leaf tasks under "${group}" are done with verifiable commands`],
    });
    void responsibility;
  }

  if (workItems.length === 0) {
    workItems.push({
      title: "Initial scope",
      description:
        "Root phase container coordinated by the project lead. Recursive expansion adds one-concern leaf tasks with verifiable acceptance criteria until the complexity budget is met.",
      priority: 0,
      suggested_responsibility: "planning",
      acceptance_criteria: ["All leaf tasks under this phase are done"],
    });
  }

  return {
    project: {
      name: projectName,
      slug,
      description: intent.slice(0, 500),
    },
    project_lead_slug: undefined,
    coherence_strategy:
      "The project lead consolidates the task tree state, validates closure criteria, and maintains coherence across agents.",
    documents: [
      {
        title: "Project vision",
        content_md: `# ${projectName}\n\n${intent}\n\n> Roadmap and tasks executed by AI agents. The project lead supervises closure and coherence.`,
      },
    ],
    milestones: [
      {
        title: "MVP",
        description: "First functional version executed by AI agents",
        executed_by: "ai_agents",
        success_criteria: [
          "All MVP tasks in done",
          "Project lead validated closure criteria",
        ],
      },
      {
        title: "Launch",
        description: "Production-ready version",
        executed_by: "ai_agents",
        success_criteria: ["QA approved", "Documentation published", "Final tasks closed"],
      },
    ],
    work_items: normalizePlannedWorkItems(workItems),
  };
}
