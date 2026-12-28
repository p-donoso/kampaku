import { impliedDeliverablePaths } from "./plan-validation.js";
import { persistedProjectChecks, preferredProjectChecks } from "../application/pm/project-checks.js";
import { ensureProjectContext, projectContextForAudience, projectFactsFingerprint } from "../application/project-context.js";
import { v4 as uuidv4 } from "uuid";
import type { AppConfig } from "../config.js";
import { createModelBroker } from "../model-broker/client.js";
import type { AgentStore } from "../persistence/agent-store.js";
import type { PmStore } from "../persistence/pm-store.js";
import { PLAN_PREVIEW_WINDOW_MS } from "../persistence/store.js";
import type { Store } from "../persistence/store.js";
import type { JournalStore } from "../persistence/journal-store.js";
import type { PostActionReviewStore } from "../persistence/post-action-store.js";
import type { MemoryStore } from "../persistence/memory-store.js";
import { buildPostActionRuntime, recordPostActionLifecycle } from "../application/pm/post-action/index.js";
import { recordDelegationJournal } from "../application/pm/journal-events.js";
import { createProject, workOrderReachability } from "../application/projects.js";
import { createMissingAgentFromSlug, defaultProjectTeamSlugs } from "../application/bootstrap/kampaku-platform-team.js";
import { decomposeIntent } from "./decompose-intent.js";
import { alignDeclaredModelFields } from "./model-fields.js";
import { separateActionableParents } from "./actionable-parents.js";
import { assertTurnBudget, type TurnDeadline } from "../agents/runtime/turn-budget.js";
import { expandUntilBudget } from "./expand-phase-leaves.js";
import { inferProjectLeadSlug, matchAgentsBatch } from "./match-agent.js";
import { assessPlanRoster, type PlanRosterFinding } from "./roster-validation.js";
import { assessPlanChecks, assessProjectPlanChecks, declarationsOf, linkedFileCheckout, type PlanCheckFinding } from "./check-validation.js";
import { resolvePlanGranularity, type PlanGranularity } from "./plan-granularity.js";
import {
  dropInvalidLeaves,
  hasVerifiableAcceptanceCriterion,
  plannedLeaves,
  formatPlanValidationIssues,
  validatePlan,
} from "./plan-validation.js";
import { snapshotPlannedComplexity } from "./work-item-complexity.js";
import { parsePlannedProject, sortWorkItemsForCreation, slugifyName, type PlannedProject, type PlannedWorkItem } from "./types.js";
import { resolveDependencyReferences } from "../application/pm/work-item-order.js";
import {
  contractDecisionRefusal,
  crossRepositoryLeafFinding,
  describePlanRepositories,
  ownFrozenPaths,
  describeRepositoryTopology,
  resolveRepositoryReference,
  type PlanRepositoryUsage,
  type RepositoryTopology,
} from "../application/pm/plan-repositories.js";
import { listOpenWorkItems } from "./open-work-items.js";
import { supersedePriorPlan } from "../application/pm/plan-supersession.js";
import { brokerOptionsFor, resolveModelProviderSettings } from "../application/settings/model-provider.js";
import { createHash } from "node:crypto";

export interface PlanAndDelegateInput {
  intent: string;
  projectSlug?: string;
  createMissingAgents?: boolean;
  granularity?: PlanGranularity;
  mode?: "preview" | "apply";
  approvalReference?: string;
  approvalFingerprint?: string;
  approvalContentHash?: string;
  /**
   * The clock of the turn that asked for this plan.
   *
   * Planning spends several model calls — one to decompose, then one per coarse node per depth to expand —
   * and all of it happens inside a single tool call, so none of it is bounded by the session loops that
   * check the turn's deadline before *their* model calls. Measured 2026-09-25 (suite 06): the intake turn
   * spent 1 063 s of a 300 s budget here and never returned. See turn-budget.ts.
   */
  turn?: TurnDeadline | undefined;
}

export interface PlanAndDelegateResult {
  projectSlug: string;
  projectId: string;
  /**
   * Every repository this plan touches, with the leaves that land there.
   *
   * Derived from the leaves, so the set an approval authorizes cannot be narrower than the work it releases, and
   * named in the preview a human reads. Before this field, a plan over two linked repositories could only ever
   * reach the first one (measured 2026-11-26 on `ffc65bb`, `.kampaku/measure/s20-spine.ts`).
   */
  repositories: PlanRepositoryUsage[];
  /**
   * The repositories this project links and the artifact that joins them, as discovered from the checkouts.
   * Absent when the project does not exist yet — a preview for a container nobody has opened has no topology.
   */
  topology?: RepositoryTopology;
  /**
   * The sentence a contract change owes when it breaks a shape another repository reads and records no decision.
   * Present means the plan is refused; `undefined` means there is nothing to decide or the decision is stated.
   */
  contractDecisionRefusal?: string;
  plannerUsed: "llm" | "stub";
  documentsCreated: number;
  milestonesCreated: number;
  workItemsCreated: number;
  granularity: PlanGranularity;
  planValidation: { ok: boolean; leafCount: number; issueCount: number };
  /** When the previewed plan stops being approvable, ISO-8601. Present only on a preview. */
  previewExpiresAt?: string;
  assignments: Array<{
    workItemId: string;
    title: string;
    assigneeSlug: string;
    reason: string;
  }>;
  /**
   * What the plan declared that this project cannot provide, resolved before anything was recorded or
   * persisted. BOARD F-102: the roster used to be previewed unvalidated and applied after a silent
   * substitution, and a criterion requiring a station the project could not have was persisted with it.
   * Empty when the plan's own roster is exactly what the project can staff.
   */
  rosterFindings: PlanRosterFinding[];
  /**
   * Criteria that require a check the linked checkout does not declare, resolved before anything is recorded or
   * applied (BOARD F-003 / suite 18 scenario B). Reported on a preview, and a reason to refuse an apply: the
   * caller's next move is a question to the emperor, not a different command.
   */
  checkFindings: PlanCheckFinding[];
  summary: string;
  approvalReference?: string;
  planFingerprint?: string;
  planContentHash?: string;
}

export interface PlanAndDelegateContext {
  store: Store;
  pmStore: PmStore;
  agentStore: AgentStore;
  config: AppConfig;
  journalStore?: JournalStore;
  skillStore?: import("../persistence/skill-store.js").SkillStore;
  memoryStore?: MemoryStore;
  wikiStore?: import("../persistence/wiki-store.js").WikiStore;
  postActionStore?: PostActionReviewStore;
}

/**
 * The line a preview (and an apply) prints about the repositories it is asking the emperor to authorize.
 *
 * One sentence per repository, with the leaves that land there, because "this change touches both" is the claim an
 * approval makes and a count would not name which side. The joining contract, when the checkouts state one, is
 * printed with the file it was read from — a topology a reader can check rather than believe.
 */
function describeRepositoriesForApproval(
  repositories: PlanRepositoryUsage[],
  topology: RepositoryTopology | undefined,
): string {
  const touched = repositories.filter((repository) => repository.leaves.length > 0);
  const unresolved = repositories.flatMap((repository) => repository.unresolved);
  const lines: string[] = [];

  if (touched.length === 0) {
    lines.push("Repositories this plan touches: none placed — every leaf names no repository and this project links none.");
  } else if (touched.length === 1) {
    lines.push(
      `Repositories this plan touches: ${touched[0].role}${touched[0].primary ? " (primary)" : ""} — ` +
        `${touched[0].leaves.map((leaf) => `"${leaf.title}"`).join(", ")}.`,
    );
  } else {
    lines.push(
      `Repositories this approval covers: ${touched.length} — ` +
        touched
          .map(
            (repository) =>
              `${repository.role}${repository.primary ? " (primary)" : ""} (${repository.leaves
                .map((leaf) => `"${leaf.title}"`)
                .join(", ")})`,
          )
          .join("; ") +
        ". Approving this plan authorizes work in each of them, and it is not complete until every one of them has landed.",
    );
  }

  if (topology) {
    const contracts = topology.contracts;
    lines.push(
      contracts.length === 0
        ? `Joined by: nothing these checkouts state — ${topology.repositories
            .map((repository) => `${repository.role}${repository.readable ? "" : " (unreadable)"}`)
            .join(", ")} declare no shared package between them.`
        : `Joined by: ${contracts
            .map((contract) => `${contract.from} (read by ${contract.to}, ${contract.evidence})`)
            .join("; ")}.`,
    );
  }

  for (const line of unresolved) lines.push(`Unresolved: ${line}`);
  return lines.join("\n");
}

function isContainerItem(item: PlannedWorkItem, allItems: PlannedWorkItem[]): boolean {
  const key = item.title.toLowerCase();
  return allItems.some((other) => other.parent_ref?.toLowerCase() === key);
}

/**
 * The phase key every node inherits from the container it belongs to.
 *
 * **A parent the plan does not carry does not name an owner.** The resolver used to fall back to the item itself
 * when `parent_ref` matched no title (`byTitle.get(...) ?? item`), so it called itself until the stack ended:
 * `submit_intent` answered `Maximum call stack size exceeded` on every attempt for a project whose plan had been
 * repaired by hand, and nothing could be added to that project again (BOARD F-103, re-measured 2026-11-23 on
 * suite 19's run `s19r23`). A reference that leads back into itself is the same shape, one hop longer.
 *
 * A node whose parent cannot be resolved stands as its own phase root — deterministic, terminating, and the only
 * reading available — and `validatePlan` reports the reference by name (`dangling_parent_ref`) so the plan is
 * repaired rather than silently reshaped.
 */
export function assignFormalPhaseKeys(items: PlannedWorkItem[]): PlannedWorkItem[] {
  const byTitle = new Map(items.map((item) => [item.title.toLowerCase(), item]));
  const keys = new Map<string, string>();
  const resolve = (item: PlannedWorkItem, visited: ReadonlySet<string>): string => {
    const titleKey = item.title.toLowerCase();
    const existing = keys.get(titleKey);
    if (existing) return existing;
    if (item.phase_key) {
      keys.set(titleKey, item.phase_key);
      return item.phase_key;
    }
    const parent = item.parent_ref ? byTitle.get(item.parent_ref.toLowerCase()) : undefined;
    const parentKey = parent?.title.toLowerCase();
    const key =
      parent && parentKey && !visited.has(parentKey)
        ? resolve(parent, new Set([...visited, titleKey]))
        : `phase-${slugifyName(item.title)}`;
    keys.set(titleKey, key);
    return key;
  };
  return items.map((item) => ({
    ...item,
    phase_key: resolve(item, new Set([item.title.toLowerCase()])),
  }));
}

function hashPlanContent(plan: PlannedProject): string {
  return createHash("sha256").update(JSON.stringify(plan)).digest("hex");
}

function buildCoherenceDocument(
  projectName: string,
  projectLeadSlug: string | undefined,
  coherenceStrategy: string | undefined,
  rootTasks: PlannedWorkItem[],
): string {
  const lines = [
    `# Coherence plan — ${projectName}`,
    "",
    "This roadmap and its task tree will be **executed by AI agents**. The project lead maintains coherence.",
    "",
    projectLeadSlug ? `**Project lead:** \`${projectLeadSlug}\`` : "",
    coherenceStrategy ? `\n${coherenceStrategy}\n` : "",
    "## Project lead role",
    "- Consolidate task and subtask tree state",
    "- Validate per-task closure criteria",
    "- Reassign or unblock subtasks without losing context",
    "",
  ];

  const roots = rootTasks.filter((item) => !item.parent_ref);
  if (roots.length > 0) {
    lines.push("## Planned root tasks");
    for (const task of roots) {
      lines.push(`- ${task.title}`);
    }
    lines.push("");
  }

  return lines.filter(Boolean).join("\n");
}

export async function planAndDelegate(
  ctx: PlanAndDelegateContext,
  input: PlanAndDelegateInput,
): Promise<PlanAndDelegateResult> {
  // Built lazily, and only when a model is actually going to be called.
  //
  // It used to be constructed here, unconditionally, which was harmless while the broker silently
  // defaulted to `http://localhost:3001/v1`; now that a missing endpoint is a real error, an eager
  // construction would make **stub mode** fail for want of an endpoint it never uses. The contract's own
  // wording is "fails at the point the model is actually needed", so the failure belongs here instead.
  let cachedBroker: ReturnType<typeof createModelBroker> | undefined;
  const broker = () => {
    cachedBroker ??= createModelBroker(
      brokerOptionsFor("planning", ctx.config, resolveModelProviderSettings(ctx.store, ctx.config)),
    );
    return cachedBroker;
  };

  const agents = ctx.agentStore.listAllAgents();
  let existingProject = input.projectSlug
    ? ctx.store.getProjectBySlug(input.projectSlug)
    : undefined;

  if (existingProject) existingProject = ensureProjectContext(ctx.store, existingProject);
  const planningFacts = existingProject ? projectContextForAudience(existingProject, "planning") : undefined;

  // **Before the plan, not after it is approved.** A checkout outside the folders this instance may write cannot be
  // planned into something executable, so the refusal is spent here, on the cheapest step, and it names the grant
  // command. Measured 2026-11-05 on suite 19's `s19r4` (BOARD F-137): a four-leaf repair plan was applied for a
  // checkout outside the grants, and only the first write discovered it.
  if (existingProject) {
    const reach = workOrderReachability(ctx.store, existingProject.slug);
    if (!reach.reachable) throw new Error(`Plan refused: ${reach.reason}`);
  }

  const openWorkItems = existingProject
    ? listOpenWorkItems(ctx.pmStore.listWorkItemsByProject(existingProject.id), ctx.agentStore)
    : [];
  // Every non-container item the project already holds, so an incremental defect plan is capped on the **project**,
  // not only on the plan in front of this call (F-258: the six-item plan grew across delegations).
  const existingLeafCount = existingProject
    ? (() => {
        const items = ctx.pmStore.listWorkItemsByProject(existingProject.id);
        const parentIds = new Set(items.map((item) => item.parentId).filter(Boolean));
        return items.filter((item) => !parentIds.has(item.id)).length;
      })()
    : 0;

  const granularity = resolvePlanGranularity({
    granularity: input.granularity,
    existingProject: Boolean(existingProject),
  });

  const approvedPreview = input.mode === "apply" && input.approvalReference
    ? ctx.store.getPlanPreview(input.approvalReference)
    : undefined;
  // **An apply resolves its approval before it spends a single model call.** The old order derived a whole
  // plan and only then discovered that the reference resolved to nothing, which made a refused apply as
  // expensive as a preview: one decomposition plus one expansion pass, up to a model call per node per depth.
  // It also put a recoverable refusal behind every failure that planning itself can raise.
  //
  // Measured 2026-09-28 (suite 07, run 16): with the reference dropped at the tool boundary (see
  // `tools/submit-intent.ts`), four apply attempts re-planned the whole project and were then refused for a
  // reason that named no field — and the second attempt died on an unrelated `parent_ref` schema error, which
  // means a schema slip in one node could consume the turn's remaining budget on a path that was going to be
  // refused anyway. A refusal that costs nothing cannot take a turn down with it.
  if (input.mode === "apply") {
    if (!input.approvalReference) {
      throw new Error(
        "Plan apply refused: approval_reference is required. Run submit_intent in preview mode first, then " +
          "approve the reference it returned. Nothing was persisted.",
      );
    }
    if (!approvedPreview) {
      // **A preview that lapsed and a preview that never existed are different answers**, and the refusal
      // says which one it is: the fix for a lapsed preview is "preview again", and the fix for a reference
      // from nowhere is "check the reference". Measured 2026-10-21 (suite 12, `s12r1`): previews carried no
      // lifetime, so there was only one answer, and it was right by accident.
      const lapsedAt = ctx.store.getPlanPreviewExpiry(input.approvalReference);
      if (lapsedAt) {
        throw new Error(
          `Plan apply refused: the preview for approval_reference "${input.approvalReference}" expired at ` +
            `"${lapsedAt}". A preview stays approvable for ${Math.round(PLAN_PREVIEW_WINDOW_MS / 3_600_000)} ` +
            "hours after it is recorded, because the plan is a statement about the checkout at that moment. " +
            "Run submit_intent in preview mode again. Nothing was persisted.",
        );
      }
      throw new Error(
        `Plan apply refused: no previewed plan matches approval_reference "${input.approvalReference}". ` +
          "Either the reference is not from this instance, or the preview it names never completed. Run " +
          "submit_intent in preview mode and approve the reference it returns. Nothing was persisted.",
      );
    }
  }
  let plan: PlannedProject;
  let plannerUsed: "llm" | "stub";
  if (approvedPreview) {
    plan = approvedPreview.plan;
    plannerUsed = approvedPreview.plannerUsed;
  } else {
    const decomposed = await decomposeIntent({
      intent: input.intent,
      projectSlug: input.projectSlug,
      existingProjectName: existingProject?.name,
      projectFacts: planningFacts,
      openWorkItems,
      agents,
      config: ctx.config,
      broker: ctx.config.plannerMode === "llm" ? broker() : undefined,
      granularity,
      turn: input.turn,
    });
    plan = decomposed.plan;
    plannerUsed = decomposed.plannerUsed;
  }

  const mode = existingProject ? "incremental" : "greenfield";
  let preparedPlan = approvedPreview ? plan : await expandUntilBudget({
    plan: plannerUsed === "llm" ? plan : dropInvalidLeaves(plan), intent: input.intent, granularity,
    broker: plannerUsed === "llm" ? broker() : undefined, mode,
    maxDepth: plannerUsed === "llm" && granularity === "standard" ? 0 : undefined,
    turn: input.turn,
  });
  const retainedPlan = plannerUsed === "llm" ? preparedPlan : dropInvalidLeaves(preparedPlan);
  preparedPlan = { ...retainedPlan, work_items: assignFormalPhaseKeys(separateActionableParents(retainedPlan.work_items)) };
  const effectiveIntent = input.intent?.trim() || approvedPreview?.intent || "";
  const intakeCheckout = linkedFileCheckout(existingProject?.repositories[0]?.url);
  const savedChecks = existingProject?.projectContext ? persistedProjectChecks(existingProject, existingProject.repositories[0]?.url) : undefined;
  const firstCheck = (savedChecks ?? declarationsOf(intakeCheckout))[0];
  const declaredCheck = firstCheck?.directory ? firstCheck.name : firstCheck?.command;
  // A model's vague acceptance statement can be made actionable with the checkout's own gate.
  // Keep the original criterion and never invent a command when the checkout declares none.
  const attachDeclaredEvidence = (candidate: PlannedProject): PlannedProject => {
    if ((!declaredCheck && !existingProject?.projectContext) || approvedPreview || plannerUsed !== "llm") return candidate;
    const leaves = new Set(plannedLeaves(candidate.work_items));
    return { ...candidate, work_items: candidate.work_items.map(item => {
      if (!leaves.has(item)) return item;
      const criteria = item.acceptance_criteria ?? [];
      const paths = impliedDeliverablePaths({ title: item.title, description: item.description });
      const repository = existingProject && resolveRepositoryReference(existingProject, item.repository);
      const itemChecks = existingProject?.projectContext
        ? repository ? persistedProjectChecks(existingProject, repository.url) : []
        : savedChecks;
      const chosen = itemChecks ? preferredProjectChecks(itemChecks, paths)[0] : firstCheck;
      if (!chosen) return item;
      const checkName = chosen.directory ? chosen.stableName ?? chosen.name : chosen.command;
      const evidence = chosen.stableName
        ? `\`${checkName}\` package check exits 0 (\`${chosen.command}\`).`
        : chosen.directory
        ? `\`${checkName}\` exits 0 in \`${chosen.directory}\` (\`${chosen.command}\`).`
        : `\`${checkName}\` exits 0 from the checkout root.`;
      const acceptance_criteria = criteria.length
        ? criteria.map(original => {
            let criterion = original;
            for (const check of itemChecks ?? []) {
              if (check.stableName) criterion = criterion.replaceAll(`\`${check.name}\``, `\`${check.stableName}\``);
            }
            const scope = `${item.title} ${item.description ?? ""}`;
            const manifest = /\b(?:node(?:\.js)?|javascript|typescript)\b/i.test(scope) ? "package.json" :
              /\bgo(?:lang)?\b/i.test(scope) ? "go.mod" : /\brust\b/i.test(scope) ? "Cargo.toml" : undefined;
            if (manifest && /\b(?:package manifest|module manifest|manifest file)\b/i.test(criterion) &&
                /\b(?:created|exists|written|present)\b/i.test(criterion)) {
              return `${criterion} ${manifest} file exists.`;
            }
            if (/\b(?:reproduc|baseline|expected failing|fails? before)\w*\b/i.test(`${item.title} ${criterion}`)) return criterion;
            if (criterion.includes(checkName) && /\b(?:exits? 0|passes|succeeds)\b/i.test(criterion)) return criterion;
            if (!criterion.includes(checkName) && hasVerifiableAcceptanceCriterion([criterion])) return criterion;
            return `${criterion} Evidence: ${evidence}`;
          })
        : [evidence];
      const originalDescription = item.description ?? "";
      const description = originalDescription.length >= 200 ? originalDescription :
        `${originalDescription}\nScope: ${item.title}. Acceptance evidence: ${acceptance_criteria.join(" ")}`;
      return { ...item, description, acceptance_criteria };
    }) };
  };
  preparedPlan = attachDeclaredEvidence({ ...preparedPlan,
    work_items: alignDeclaredModelFields(preparedPlan.work_items, existingProject?.description) });
  let validation = validatePlan(preparedPlan, {
    intent: effectiveIntent,
    granularity,
    mode,
    existingLeafCount,
    strictCriteria: plannerUsed === "llm",
  });
  if (plannerUsed === "llm" && !validation.ok && !approvedPreview) {
    assertTurnBudget(input.turn, "Plan repair");
    const repair = await broker().chat([
      {
        role: "system",
        content: "You repair Kampaku execution plans. Return only a complete JSON plan matching the original schema. Preserve the requested scope and existing project context. Fix every validation issue by making leaf descriptions at least 200 characters and giving each leaf an acceptance criterion that names either a path it must produce or a check command this repository declares. Never name an ecosystem the repository does not declare, and never carry a command over from another project. Do not add generic future phases or silently drop requested implementation work.",
      },
      {
        role: "user",
        content: JSON.stringify({
          intent: input.intent,
          invalid_plan: preparedPlan,
          validation_issues: formatPlanValidationIssues(validation.issues),
        }),
      },
    ], { deadlineAt: input.turn?.deadlineAt });
    const repaired = parsePlannedProject(JSON.parse(repair.content));
    if (input.projectSlug && repaired.project) repaired.project.slug = input.projectSlug;
    preparedPlan = attachDeclaredEvidence({ ...repaired, work_items: alignDeclaredModelFields(
      assignFormalPhaseKeys(separateActionableParents(repaired.work_items)), existingProject?.description) });
    validation = validatePlan(preparedPlan, {
    intent: effectiveIntent,
    granularity,
    mode,
    existingLeafCount,
    strictCriteria: plannerUsed === "llm",
  });
  }
  if (plannerUsed === "llm" && !validation.ok) {
    throw new Error(`LLM plan failed validation after repair:\n${formatPlanValidationIssues(validation.issues)}`);
  }
  // **The plan's own declared roster is resolved here, before the plan is recorded or applied** (BOARD
  // F-102). Everything downstream — the preview record, the content hash the approval is bound to, the owners
  // the apply persists — reads the plan *after* this call, so what the emperor approves is what the apply
  // writes. Two things it can find: a leaf the plan gave to a station this project cannot have, and a criterion
  // that requires an author other than the leaf's own on a project with one seat. Both are reported; neither
  // is discovered later by reading back the leaves and noticing who owns them.
  //
  // Measured on suite 08's fifth re-run (`s08r12`): four platform stations previewed, an apply that refused
  // them, four leaves re-owned by the project's single lead with the preview's criteria left standing, and a
  // phase gate whose criterion — *"The auditor authored none of leaves one to three"* — nobody could satisfy.
  const prospectiveSlug = input.projectSlug ?? plan.project?.slug ?? slugifyName("new-project");
  const rosterLeadSlug =
    plan.project_lead_slug ??
    inferProjectLeadSlug(ctx.agentStore, input.intent, prospectiveSlug) ??
    (input.createMissingAgents === true ? `${prospectiveSlug}-lead` : undefined);
  let roster = assessPlanRoster(preparedPlan.work_items, {
    projectSlug: prospectiveSlug,
    projectLeadSlug: rosterLeadSlug,
    agentStore: ctx.agentStore,
  });
  preparedPlan = { ...preparedPlan, work_items: roster.workItems };
  let rosterReasonByTitle = new Map(roster.owners.map((owner) => [owner.title, owner.reason]));
  plan.work_items = preparedPlan.work_items;
  // **The plan's checks are read against the checkout before anything is recorded or applied.** A criterion
  // naming a check the repository does not declare is either a default carried over from another project or a
  // command invented for a checkout that has none; both are the defect F-003 keeps producing, and the second is
  // suite 18's scenario B word for word. Measured 2026-11-05 (`s18a1`): the front office said plainly that the
  // checkout declared no check and then applied a plan whose every leaf named
  // `python3 -m unittest discover -s tests -v` on a repository with no `tests/` directory.
  const linkedRepositoryUrl = ctx.store.getProjectBySlug(prospectiveSlug)?.repositories[0]?.url;
  const linkedCheckout = linkedFileCheckout(linkedRepositoryUrl);
  const assessChecks = (items: PlannedWorkItem[]) => existingProject?.projectContext
    ? assessProjectPlanChecks(items, existingProject)
    : assessPlanChecks(items, {
    checkoutPath: linkedCheckout,
    repositoryLabel: linkedRepositoryUrl,
    persistedChecks: savedChecks,
  });
  let checks = assessChecks(preparedPlan.work_items);
  // **A plan that names a check the checkout does not declare gets one repair pass before preview.** Measured
  // 2026-12-22 on suite 25 `s25r56` beat 3: the lead previewed and approved two plans whose criteria still
  // carried `go test -v -run Integration` beside a checkout declaring only make check/go build; apply refused
  // the untraceable check, the lead re-previewed instead of correcting it, and the 45-minute turn ended with 0
  // work items. The planner already repairs validation failures; check findings are the same kind of fix and
  // belong in the same layer, not in another model round-trip (F-329).
  if (plannerUsed === "llm" && !approvedPreview && checks.findings.length > 0) {
    assertTurnBudget(input.turn, "Plan check repair");
    try {
      const repair = await broker().chat([
        {
          role: "system",
          content:
            "You repair Kampaku execution plans whose acceptance criteria name check commands the repository " +
            "does not declare. Return only a complete JSON plan matching the original schema. Preserve every " +
            "work item, owner, dependency and scope. Rewrite only the criteria named in check_findings so they " +
            "name one of the repository's declared checks (or a file/path fact), using the exact declared " +
            "command. Never invent a command, never add a new phase, and never drop requested work.",
        },
        {
          role: "user",
          content: JSON.stringify({
            intent: input.intent,
            invalid_plan: preparedPlan,
            check_findings: checks.findings,
            declared_checks: checks.summary,
          }),
        },
      ], { deadlineAt: input.turn?.deadlineAt });
      const repaired = parsePlannedProject(JSON.parse(repair.content));
      if (input.projectSlug && repaired.project) repaired.project.slug = input.projectSlug;
      const candidate = { ...repaired, work_items: assignFormalPhaseKeys(separateActionableParents(repaired.work_items)) };
      const candidateValidation = validatePlan(candidate, {
        intent: effectiveIntent,
        granularity,
        mode,
        existingLeafCount,
        strictCriteria: plannerUsed === "llm",
      });
      if (candidateValidation.ok) {
        const candidateRoster = assessPlanRoster(candidate.work_items, {
          projectSlug: prospectiveSlug,
          projectLeadSlug: rosterLeadSlug,
          agentStore: ctx.agentStore,
        });
        const candidateWithRoster = { ...candidate, work_items: candidateRoster.workItems };
        const candidateChecks = assessChecks(candidateWithRoster.work_items);
        if (candidateChecks.findings.length < checks.findings.length) {
          preparedPlan = candidateWithRoster;
          roster = candidateRoster;
          rosterReasonByTitle = new Map(roster.owners.map((owner) => [owner.title, owner.reason]));
          checks = candidateChecks;
          plan.work_items = preparedPlan.work_items;
        }
      }
    } catch {
      // Keep the original plan and its findings: a failed repair must not discard the caller's plan.
    }
  }
  // **Which repositories this plan touches, resolved before anything is recorded or applied.**
  //
  // A plan over a project that links two repositories used to be approved as one unit while only the first
  // repository could receive work, so the approval named a change the platform could apply to half of
  // (measured 2026-11-26 on `ffc65bb`). Two things are resolved here, and both are refusals rather than
  // substitutions: a leaf naming a repository this project does not link, and a breaking contract change over
  // two repositories with no versioning decision recorded. What the emperor approves is then a set of
  // repositories it can read, not an intention.
  const planProject = ctx.store.getProjectBySlug(prospectiveSlug);
  const planRepositories: PlanRepositoryUsage[] = planProject
    ? describePlanRepositories(
        planProject,
        preparedPlan.work_items.map((item) => ({
          id: item.title,
          title: item.title,
          status: "todo",
          ...(item.repository ? { repository: item.repository } : {}),
        })),
      )
    : [];
  const topology = planProject ? describeRepositoryTopology(planProject) : undefined;
  const unresolvedRepositories = planRepositories.flatMap((repository) => repository.unresolved);
  // A leaf whose **evidence** names two checkouts has no dispatch that can satisfy it, and the place to say so
  // is here rather than at the job. Measured 2026-11-26 on suite 20's `s20r1`: the verification leaf was
  // leased into the service checkout and answered `WORKER_INCOMPLETE_MUTATIONS` with three boundary refusals,
  // after the plan had been approved and both real leaves had landed (BOARD F-171).
  const crossRepositoryFindings = planProject
    ? preparedPlan.work_items.flatMap((item) => {
        const crossRepository = crossRepositoryLeafFinding(planProject, {
          id: item.title,
          title: item.title,
          ...(item.repository ? { repository: item.repository } : {}),
          criteria: item.acceptance_criteria ?? [],
        });
        // **A freeze that belongs to the other side is made, not refused.** The plan's way of saying "do not touch the
        // sibling" is to freeze the sibling's tree; the write boundary already guarantees that, and as a freeze on
        // this leaf it forbids the edit the leaf exists to make. `ownFrozenPaths` keeps the paths inside this leaf's
        // checkout and drops the rest (suite 20 run `s20r6`). Refusing here was the earlier reading, and the plan was
        // measured writing it this way — the planner is not wrong; the field is not the place for an isolation claim.
        return [crossRepository].filter((finding): finding is string => Boolean(finding));
      })
    : [];
  const contractRefusal = planProject
    ? contractDecisionRefusal(
        planProject,
        preparedPlan.work_items.map((item) => ({
          id: item.title,
          title: item.title,
          status: "todo",
          ...(item.repository ? { repository: item.repository } : {}),
          criteria: item.acceptance_criteria ?? [],
        })),
        plan.contract_decision,
      )
    : undefined;
  // **An apply takes the preview's fingerprint and content hash; it does not re-derive them.** The approval the
  // apply is presenting was recorded against a *preview*, and `recordPlanApproval` already proved that approval
  // matched that preview's fingerprint, content hash and project. Re-deriving here measures something else —
  // this call's request — so a caller that restates its own request even slightly (the planner's default
  // `granularity` resolves differently once the project exists, or the field is simply omitted on the retry)
  // gets a hash the approval was never about, and the apply is refused for a reason the caller cannot see.
  //
  // Measured 2026-09-26 taking suite 07 (run 10, after the front office stopped re-reading the checkout and the
  // sequence finally reached the apply): the lead previewed at 20:42:56 and approved at 20:43:00 with matching
  // fingerprints, then called `submit_intent` four more times and **never once with `mode: "apply"`** — every
  // attempt was refused, no work item was persisted, and the turn stopped at its budget with the plan sitting
  // one call away. The approval is bound to the preview; the apply should be too.
  const planFingerprint = approvedPreview ? approvedPreview.planFingerprint : createHash("sha256").update(JSON.stringify({ intent: input.intent.trim(), projectSlug: input.projectSlug ?? plan.project?.slug ?? null, granularity })).digest("hex");
  const planContentHash = approvedPreview ? approvedPreview.planContentHash : hashPlanContent({ ...plan, work_items: preparedPlan.work_items });

  if (input.mode === "apply") {
    // **Every unmet condition is reported, with the values it compared.** The previous form listed eight
    // checks in one boolean and answered with one sentence naming none of them, so a caller could not tell a
    // lost approval from a slug mismatch from a hash that had drifted, and its only rational move was to
    // repeat the call. Measured 2026-09-28 (suite 07, run 16): five apply attempts over four minutes, each
    // rejected by the same sentence, one call away from a working plan. A refusal is a message to the caller;
    // one that does not say what to change is not a message.
    const short = (value: string | undefined) => (value ? `${value.slice(0, 12)}…` : "absent");
    const problems: string[] = [];
    if (!input.projectSlug?.trim()) {
      problems.push("project_slug is required and was absent.");
    } else if (input.projectSlug !== approvedPreview?.projectSlug) {
      problems.push(
        `project_slug "${input.projectSlug}" is not the project this plan was previewed for ` +
          `("${approvedPreview?.projectSlug}").`,
      );
    }
    if (approvedPreview?.projectFactsFingerprint && planningFacts &&
      approvedPreview.projectFactsFingerprint !== projectFactsFingerprint(planningFacts)) {
      problems.push("Project context changed since the preview. Preview and approve the plan again.");
    }
    if (input.approvalFingerprint !== planFingerprint) {
      problems.push(
        `approval_fingerprint ${short(input.approvalFingerprint)} does not match the previewed plan's ` +
          `${short(planFingerprint)}.`,
      );
    }
    if (input.approvalContentHash !== planContentHash) {
      problems.push(
        `approval_content_hash ${short(input.approvalContentHash)} does not match the previewed plan's ` +
          `${short(planContentHash)}.`,
      );
    }
    // Asked with the slug the preview was recorded under, so this cannot report "no approval" for an approval
    // that exists under a slug the caller merely spelled differently — that case is named above, as a slug
    // mismatch, which is what it is.
    // **A roster this project cannot staff is a refusal of the plan, not a substitution the caller discovers
    // by reading back the leaves.** With the preview check above in place this is empty for every preview
    // recorded after it; it fires for a preview that predates it, or for a plan whose declared owners changed
    // between the preview and the apply. Either way the answer names the leaf, the declared owner and the seat
    // the project would have to give it, so the caller's move is to preview again, not to guess.
    for (const finding of roster.findings) {
      if (finding.kind !== "roster_refused") continue;
      problems.push(finding.detail);
    }
    // A leaf nobody can place is the same class of refusal: applying it would persist work with no checkout
    // behind it, or — worse — silently re-point it at the first repository and report the change as complete.
    for (const unresolved of unresolvedRepositories) problems.push(unresolved);
    for (const finding of crossRepositoryFindings) problems.push(finding);
    if (contractRefusal) problems.push(contractRefusal);
    // A criterion that requires a check nothing in the checkout declares is the same kind of refusal: the plan
    // asks for evidence the repository cannot produce, and applying it would persist a promise nobody can keep.
    for (const finding of checks.findings) {
      problems.push(finding.detail);
    }
    // **A checkout with no check cannot be the source of the check its plan is judged by.** Measured 2026-12-11 on
    // suite 18's `s18r20` scenario B: a README-only checkout produced a plan that established `npm test` in the
    // manifest the plan itself created — the check came from the plan, not from the repository. The factory must
    // ask which command proves the change first (BOARD F-255). An apply on such a checkout refuses; the question
    // stays the operator's to answer.
    if (checks.declaresNothing) {
      problems.push(
        `This checkout declares no check at all: nothing in ${checks.repositoriesWithoutChecks?.join(", ") ?? linkedRepositoryUrl ?? linkedCheckout ?? "the repository"} ` +
          `declares one, and a plan cannot establish the check it is then judged by. Ask the emperor which command ` +
          `proves this change, record the answer, and apply again. Nothing was persisted.`,
      );
    }
    if (
      problems.length === 0 &&
      input.approvalReference &&
      input.projectSlug &&
      !ctx.store.hasPlanApproval(
        approvedPreview?.projectSlug ?? input.projectSlug,
        input.approvalReference,
        planFingerprint,
        planContentHash,
      )
    ) {
      problems.push(
        `no live approval is recorded for reference "${input.approvalReference}" with this fingerprint and ` +
          "content hash. An approval expires, and a lapse of 24 hours is the default; approve the preview " +
          "again, or preview again if the plan changed.",
      );
    }
    // **A second plan cannot silently clone an unfinished tree.** Measured 2026-12-22 on suite 25
    // `s25r51` beat 5d (F-317): while Phase 2's `create-server-entry` was in progress, a re-plan applied
    // duplicate Phase 2–5 containers and leaves beside the original tree, leaving two contradictory sets of
    // open work items. Reuse/extend the open items, or complete/cancel them before applying a new plan.
    if (existingProject) {
      const openByTitle = new Map(
        ctx.pmStore
          .listWorkItemsByProject(existingProject.id)
          .filter((item) => item.status !== "done" && item.status !== "cancelled")
          .map((item) => [item.title.trim().toLowerCase(), item]),
      );
      const repeated = preparedPlan.work_items
        .filter((item) => openByTitle.has(item.title.trim().toLowerCase()))
        .map((item) => item.title);
      if (repeated.length > 0) {
        problems.push(
          `The plan repeats open work items already on project "${existingProject.slug}": ${repeated
            .map((title) => `"${title}"`)
            .join(", ")}. Extend the existing items or finish/cancel them before applying a new tree; nothing ` +
            "was persisted.",
        );
      }
    }
    if (problems.length > 0) {
      throw new Error(
        `Plan apply refused:\n- ${problems.join("\n- ")}\nNothing was persisted.`,
      );
    }
  }

  if (input.mode === "preview") {
    const previewSlug = plan.project?.slug ?? input.projectSlug ?? slugifyName("new-project");
    const approvalReference = `plan-${uuidv4()}`;
    const { expiresAt: previewExpiresAt } = ctx.store.recordPlanPreview({ projectSlug: previewSlug, approvalReference, planFingerprint, planContentHash, plan: { ...plan, work_items: preparedPlan.work_items }, plannerUsed, intent: input.intent, projectFactsFingerprint: planningFacts ? projectFactsFingerprint(planningFacts) : undefined, projectFacts: planningFacts });
    return {
      projectSlug: previewSlug,
      projectId: "",
      plannerUsed,
      documentsCreated: 0,
      milestonesCreated: 0,
      workItemsCreated: 0,
      granularity,
      planValidation: { ok: validation.ok, leafCount: validation.leafCount, issueCount: validation.issues.length },
      rosterFindings: roster.findings,
      checkFindings: checks.findings,
      repositories: planRepositories,
      ...(topology ? { topology } : {}),
      ...(contractRefusal ? { contractDecisionRefusal: contractRefusal } : {}),
      // The owners listed here are the owners the apply will persist, not the ones the plan declared — and where
      // the two differ the reason says so. A preview whose assignment list is a different roster than the one
      // that lands is the defect this file's roster check exists to remove (BOARD F-102).
      assignments: preparedPlan.work_items.map((item) => ({
        workItemId: "",
        title: item.title,
        assigneeSlug: item.assignee_slug ?? "unassigned",
        reason: rosterReasonByTitle.get(item.title) ?? "Preview only; requires lead approval before persistence",
      })),
      summary: [
        `Plan preview for "${previewSlug}". No project, agents, tasks, documents, or assignments were persisted. Approval reference: ${approvalReference}`,
        // **Every repository the approval would authorize, named.** An approval that named one side of a change
        // it released both sides of would be a licence to apply work nobody read (eval suite 20).
        ...[describeRepositoriesForApproval(planRepositories, topology)],
        roster.summary,
        checks.summary,
        contractRefusal ? `Refused as written: ${contractRefusal}` : undefined,
        ...crossRepositoryFindings.map((finding) => `Refused as written: ${finding}`),
      ].filter(Boolean).join("\n\n"),
      approvalReference,
      // The preview's own lifetime, in the preview's own report. A caller that has to guess when an approval
      // stops being usable will approve one that cannot be applied (BOARD F-012): an approval carries an
      // expiry and the preview it points at now carries the same one, so both numbers are in the answer.
      previewExpiresAt,
      planFingerprint,
      planContentHash,
    };
  }

  let project = existingProject;
  if (!project && plan.project) {
    project = createProject(ctx.store, {
      slug: plan.project.slug,
      name: plan.project.name,
      description: plan.project.description,
      status: "planning",
    }, { workspaceRoot: ctx.config.workspaceRoot });
  } else if (!project) {
    const name = "New Project";
    project = createProject(ctx.store, {
      slug: input.projectSlug ?? slugifyName(name),
      name,
      description: input.intent.slice(0, 500),
      status: "planning",
    }, { workspaceRoot: ctx.config.workspaceRoot });
  }

  const createMissingAgents = input.createMissingAgents === true;
  const projectLeadSlug =
    plan.project_lead_slug ??
    inferProjectLeadSlug(ctx.agentStore, input.intent, project.slug) ??
    (createMissingAgents ? `${project.slug}-lead` : undefined);

  // Create an explicitly requested project team before resolving the lead and
  // routing tasks, so the project record and root work actually belong to it.
  const sortedItems = sortWorkItemsForCreation(plan.work_items);
  const seatsWithoutCapabilities: string[] = [];
  if (createMissingAgents) {
    const slugsToCreate = new Set<string>();
    const teamSlug = project.slug ?? slugifyName(project.name);
    for (const teamMember of defaultProjectTeamSlugs(teamSlug)) {
      slugsToCreate.add(teamMember);
    }
    if (projectLeadSlug) slugsToCreate.add(projectLeadSlug);
    for (const item of sortedItems) {
      if (item.assignee_slug) slugsToCreate.add(item.assignee_slug);
    }
    for (const slug of slugsToCreate) {
      const item = sortedItems.find((entry) => entry.assignee_slug === slug);
      const parentSlug =
        slug.endsWith("-lead") || !projectLeadSlug || slug === projectLeadSlug
          ? "kampaku"
          : projectLeadSlug;
      const created = createMissingAgentFromSlug(
        ctx.agentStore,
        slug,
        item?.suggested_responsibility,
        parentSlug,
        ctx.skillStore,
      );
      // A seat whose role matches no known skill has no capabilities at all. It used to be created
      // silently, so the plan named an agent that could do nothing and nothing reported it
      // (BOARD F-023). Collected here and stated in the plan summary below.
      if (created && created.skills.matchedRole === null) {
        seatsWithoutCapabilities.push(slug);
      }
    }
  }

  const projectLead = projectLeadSlug
    ? ctx.agentStore.getAgentBySlugOrId(projectLeadSlug)
    : undefined;

  ctx.store.updateProjectPlanning(project.id, {
    planGranularity: granularity,
    ...(projectLead ? { projectLeadAgentId: projectLead.id } : {}),
    ...(plan.coherence_strategy != null ? { coherenceStrategy: plan.coherence_strategy } : {}),
  });

  const now = new Date().toISOString();
  const kampaku = ctx.agentStore.getKampakuAgent();

  const coherenceDoc = buildCoherenceDocument(
    project.name,
    projectLeadSlug,
    plan.coherence_strategy,
    plan.work_items,
  );

  const documents = [...(plan.documents ?? [])];
  if (!documents.some((d) => /coherence/i.test(d.title))) {
    documents.push({
      title: "Coherence plan",
      content_md: coherenceDoc,
    });
  }

  // **A re-plan replaces its own previous output, and says so where a reader will look.** Measured 2026-10-20
  // (suite 07's `s07r22`, BOARD F-119): a second apply over an applied plan cancelled the first eight items and
  // left the first plan's pages and milestone published as current, so the surface held two contradicting trees
  // and a cold reader had to arbitrate which was real. The supersession happens **before** this plan's records are
  // written, so "the previous plan" is unambiguous, and it touches only `origin: "plan"` rows — a project's
  // knowledge pages are not this plan's output and are left alone however stale they are.
  const superseded = existingProject
    ? supersedePriorPlan(ctx.store, ctx.pmStore, ctx.wikiStore, project, {
        documentTitles: documents.map((doc) => doc.title),
        milestoneTitles: (plan.milestones ?? []).map((milestone) => milestone.title),
      })
    : undefined;

  let documentsCreated = 0;
  for (const doc of documents) {
    ctx.pmStore.createDocument({
      id: uuidv4(),
      projectId: project.id,
      slug: slugifyName(doc.title),
      title: doc.title,
      contentMd: doc.content_md,
      createdAt: now,
      updatedAt: now,
    });
    documentsCreated += 1;
  }

  let milestonesCreated = 0;
  for (const [index, milestone] of (plan.milestones ?? []).entries()) {
    ctx.pmStore.createMilestone({
      id: uuidv4(),
      projectId: project.id,
      title: milestone.title,
      description: milestone.description,
      targetDate: milestone.target_date,
      sortOrder: index,
      status: "planned",
      successCriteria: milestone.success_criteria ?? [],
      executedBy: milestone.executed_by ?? "ai_agents",
    });
    milestonesCreated += 1;
  }

  const routing = await matchAgentsBatch(sortedItems, {
    agentStore: ctx.agentStore,
    config: ctx.config,
    // Only when a model is in play. Routing in stub mode is deterministic and must not require an
    // endpoint, which is what the lazy `broker()` exists for.
    broker: plannerUsed === "llm" ? broker() : undefined,
    projectSlug: project.slug,
    projectLeadSlug,
    intent: input.intent,
    pmStore: ctx.pmStore,
    skillStore: ctx.skillStore,
    turn: input.turn,
  });

  const existingItems = ctx.pmStore.listWorkItemsByProject(project.id);
  const sortOffset = existingItems.length ? Math.max(...existingItems.map(item => item.sortOrder)) + 1 : 0;
  const workItemIdByTitle = new Map<string, string>(existingItems.map(item => [item.title.toLowerCase(), item.id]));
  const assignments: PlanAndDelegateResult["assignments"] = [];
  let workItemsCreated = 0;

  for (const [index, item] of sortedItems.entries()) {
    let { agent, reason } = routing.get(item.title) ?? {
      agent: kampaku,
      reason: "Fallback",
    };

    if (isContainerItem(item, plan.work_items) && projectLead) {
      agent = projectLead;
      reason = "Container task assigned to project lead for coherence oversight";
    }

    const parentId = item.parent_ref
      ? workItemIdByTitle.get(item.parent_ref.toLowerCase())
      : undefined;

    const workItemId = uuidv4();
    const createdAt = new Date().toISOString();

    ctx.pmStore.createWorkItem({
      id: workItemId,
      projectId: project.id,
      parentId,
      title: item.title,
      description: item.description,
      status: "todo",
      priority: item.priority,
      sortOrder: sortOffset + index,
      assigneeAgentId: agent.id,
      assignedByAgentId: projectLead?.id ?? kampaku.id,
      routingReason: reason,
      acceptanceCriteria: item.acceptance_criteria ?? [],
      // **Only the freezes this leaf can be held to.** A plan says "do not touch the other side" by freezing the
      // sibling's checkout, which the write boundary already guarantees and cannot honour as a freeze — so those paths
      // are dropped here rather than refused, and reported in the preview (`ownFrozenPaths`, suite 20 run `s20r6`).
      frozenPaths: ownFrozenPaths(
        project,
        resolveRepositoryReference(project, item.repository)?.url,
        item.frozen_paths ?? [],
      ).own,
      // **The repository this leaf lands in, resolved to its url.** Resolved here rather than stored as the plan
      // wrote it, so the record is an identity that a later rename of a role cannot re-point: a leaf released into
      // the client's checkout stays recorded against the client's checkout. Absent means the primary repository,
      // which is every single-repository plan and the only thing a job could reach before this field existed.
      ...(resolveRepositoryReference(project, item.repository)
        ? { repository: resolveRepositoryReference(project, item.repository)!.url }
        : {}),
      // The planner names its dependencies by title — that is what a model can write while authoring a plan —
      // and they are resolved here to the ids this loop has already assigned. Stored by id so a later
      // retitling cannot silently detach the graph, which is what BOARD F-069 measured in run 18's store.
      // A forward edge to a step not yet written stays a title, and `dependsOnSatisfied` still honours it.
      dependsOn: resolveDependencyReferences(item.depends_on ?? [], workItemIdByTitle),
      complexity: snapshotPlannedComplexity(item, plan.work_items, granularity),
      phaseKey: item.phase_key,
      createdAt,
      updatedAt: createdAt,
    });

    ctx.pmStore.recordDelegationEvent({
      workItemId,
      fromAgentId: projectLead?.id ?? kampaku.id,
      toAgentId: agent.id,
      reason,
      occurredAt: createdAt,
    });

    recordDelegationJournal(ctx.journalStore, ctx.pmStore, {
      projectId: project.id,
      workItemId,
      parentId,
      title: item.title,
      fromAgentId: projectLead?.id ?? kampaku.id,
      toAgentId: agent.id,
      reason,
      occurredAt: createdAt,
    });

    recordPostActionLifecycle(
      buildPostActionRuntime({
        pmStore: ctx.pmStore,
        agentStore: ctx.agentStore,
        reviewStore: ctx.postActionStore,
        store: ctx.store,
        journalStore: ctx.journalStore,
        memoryStore: ctx.memoryStore,
        wikiStore: ctx.wikiStore,
      }),
      {
        event: "delegation_completed",
        projectId: project.id,
        agentSlug: agent.slug,
        workItemId,
        referenceId: `${workItemId}:delegation`,
        summary: `Delegated "${item.title}" to ${agent.slug}. Reason recorded: ${reason}`,
        decisions: [reason],
        acceptanceCriteria: item.acceptance_criteria ?? [],
      },
    );

    workItemIdByTitle.set(item.title.toLowerCase(), workItemId);
    assignments.push({
      workItemId,
      title: item.title,
      assigneeSlug: agent.slug,
      reason,
    });
    workItemsCreated += 1;
  }

  const leadNote = projectLeadSlug ? `\nProject lead: ${projectLeadSlug}` : "";
  const validationNote = validation.ok
    ? `${validation.leafCount} validated leaf tasks (${granularity})`
    : `Plan validation warnings:\n${formatPlanValidationIssues(validation.issues)}`;
  // ...and it names the operation that closes the gap, because "give them a skill explicitly" was an
  // instruction with nothing behind it until `create_skill` existed: a capability the seed catalog does
  // not ship could not be authored at all, so a seat for an uncovered aspect could only be renamed or
  // left short (BOARD F-022).
  const capabilityWarning = seatsWithoutCapabilities.length > 0
    ? `Seats created with no capabilities: ${seatsWithoutCapabilities.join(", ")}. Their role name matched no known skill, so they were created without skills and cannot do work. Author what their aspect needs with create_skill (project_slug names this project, so it is scoped to it) and assign that slug, give them a seed skill explicitly, or name the role after an aspect the repository has.`
    : undefined;
  // The supersession is reported, not performed quietly: the reader of this apply needs to know that a previous
  // plan's pages stopped being current, or the surface silently loses history it was told to keep (BOARD F-119).
  const supersessionNote = superseded
    ? [
        superseded.archivedDocuments.length > 0
          ? `Superseded ${superseded.archivedDocuments.length} plan document(s) from the previous plan: ` +
            `${superseded.archivedDocuments.join(", ")}. They are archived, not deleted, and each now says so.`
          : undefined,
        superseded.cancelledMilestones.length > 0
          ? `Cancelled ${superseded.cancelledMilestones.length} previous milestone(s) this plan does not restate: ` +
            `${superseded.cancelledMilestones.join("; ")}.`
          : undefined,
      ]
        .filter(Boolean)
        .join("\n")
    : undefined;

  // The repositories the apply actually persisted leaves into — read back from the items, not from the plan
  // that produced them, so the apply's report and the store cannot disagree.
  const appliedRepositories = describePlanRepositories(project, ctx.pmStore.listWorkItemsByProject(project.id));

  const summary = [
    `Project "${project.name}" (${project.slug})${leadNote}`,
    `${workItemsCreated} task(s) in recursive tree for AI agents`,
    describeRepositoriesForApproval(appliedRepositories, topology),
    validationNote,
    supersessionNote,
    // Stated in the apply's own report as well as in the preview's, so a plan applied with a criterion no seat
    // on this project can satisfy says so at the moment it is applied rather than at the moment somebody tries
    // to sign it.
    roster.summary,
    capabilityWarning,
    `${milestonesCreated} roadmap milestone(s) [executed by AI]`,
    assignments.map((a) => `  - ${a.title} → ${a.assigneeSlug}`).join("\n"),
  ]
    .filter(Boolean)
    .join("\n");

  return {
    projectSlug: project.slug,
    projectId: project.id,
    plannerUsed,
    documentsCreated,
    milestonesCreated,
    workItemsCreated,
    granularity,
    planValidation: {
      ok: validation.ok,
      leafCount: validation.leafCount,
      issueCount: validation.issues.length,
    },
    assignments,
    rosterFindings: roster.findings,
    checkFindings: checks.findings,
    repositories: appliedRepositories,
    ...(topology ? { topology } : {}),
    summary,
  };
}
