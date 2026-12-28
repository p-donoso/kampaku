import { ensureProjectContext } from "../project-context.js";
import { existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { AppConfig } from "../../config.js";
import { createGoalWithPlan } from "../../planner/create-goal.js";
import { deriveFrozenPaths, extractImpliedFilePaths, freezeCoversPath } from "../../delegator/plan-validation.js";
import { inferReadOnlyJob } from "./deliverable-requirements.js";
import { completionRecordFromJournal } from "./report-quote.js";
import { dispatchRequiredChecks, expectsFailingCheck } from "./leaf-checks.js";
import { baselineBefore, type BaselineObservation } from "./baseline-checks.js";
import type { AgentStore } from "../../persistence/agent-store.js";
import type { PmStore, ProjectDocumentRecord, WorkItemRecord } from "../../persistence/pm-store.js";
import type { SkillStore } from "../../persistence/skill-store.js";
import type { Store, JobRecord, JobResultRecord } from "../../persistence/store.js";
import type { MemoryStore } from "../../persistence/memory-store.js";
import type { JournalStore } from "../../persistence/journal-store.js";
import type { BlockageStore } from "../../persistence/blockage-store.js";
import { recordCompletionReportJournal, recordCompletionAgentMemory, type CompletionRecipientContext } from "./journal-events.js";
import { buildPostActionRuntime, recordPostActionLifecycle } from "./post-action/index.js";
import {
  evaluateJobCheckResults,
  inferRequiredChecksFromWorkItem,
} from "./work-item-checks.js";
import { linkedFileCheckout } from "../../delegator/check-validation.js";
import { runPhaseCompletionHooks } from "./phase-completion-hook.js";
import { ensurePhaseAuditorAfterLeafDone, phaseGateOwesNoFiles } from "./phase-auditor-gate.js";
import { formatAcceptanceCriteriaForWorker } from "./acceptance-criteria.js";
import { jobConcluded, shouldBlockDishonestSuccess } from "./done-honesty.js";
import { resolveAbsentTestFiles, resolveNamedSymbolFiles } from "./named-symbol-paths.js";
import { foreignCheckoutPaths, resolveRepositoryReference } from "./plan-repositories.js";
import {
  buildClosureRefusal,
  recordClosureRefusal,
  type ClosureBlock,
  type ClosureRefusal,
} from "./closure-refusal.js";
import {
  manualEvidenceBlockDetail,
  openManualEvidenceGates,
  resolveManualEvidenceFromAnswer,
} from "./manual-evidence-gate.js";
import type { QuestionStore } from "../../persistence/question-store.js";
import { ensureLeafSplitWorkItem, isOverweightLeaf, linkedCheckoutPath } from "./leaf-splitter.js";
import { recallLearningsForJob } from "./job-memory.js";
import {
  resolveProjectJobContext,
  type ProjectJobContext,
} from "./project-repository.js";
import {
  canExecuteLeaf,
  collectLeavesInOrder,
  isReleasableUnderBlockedContainer,
} from "./work-item-order.js";
import { getProjectExecutionGate } from "./project-execution-gate.js";
import { readDispatchRepetition } from "./dispatch-repetition.js";
import {
  requiredCapabilitiesForJob,
  resolveDispatchCapability,
  type CarrierSkill,
  type DispatchSeat,
} from "./dispatch-capability.js";
import { rollupDerivedStatusForItemAndAncestors } from "./work-item-parent-rollup.js";
import {
  cancelJobsForWorkItem,
  WORK_ITEM_SUPERSEDED_CODE,
} from "../jobs/work-item-jobs.js";

export class ExecuteWorkItemError extends Error {
  constructor(
    message: string,
    readonly code: "NOT_FOUND" | "VALIDATION" | "CONFLICT",
  ) {
    super(message);
    this.name = "ExecuteWorkItemError";
  }
}

export interface ExecuteWorkItemContext {
  store: Store;
  pmStore: PmStore;
  agentStore: AgentStore;
  skillStore: SkillStore;
  config: AppConfig;
  memoryStore?: MemoryStore;
  /**
   * What a release refusal reads to explain itself — see `CanExecuteReadContext`.
   *
   * Optional because old callers predate them, and their absence degrades the **sentence**, never the
   * decision: an item with a refusal on record is still refused without the journal, it is only described as
   * an unrecorded block (BOARD F-089, where `execute_work_item` refused a leaf over a container whose own
   * child held a readable refusal and named no rule at all).
   */
  journalStore?: JournalStore;
  blockageStore?: BlockageStore;
  questionStore?: QuestionStore;
}

export interface ExecuteWorkItemResult {
  workItemId: string;
  goalId?: string;
  jobId?: string;
  objective: string;
  /** The role the **project** declares for the repository this job lands in. */
  repositoryRole?: string;
  /** That repository's url, so a caller can name the side of the change this job was released for. */
  repositoryUrl?: string;
}

/**
 * Whether the factory can actually run this work, asked of the executor rather than of the assignee.
 *
 * The check this replaces asked the **assignee's skill catalog** whether a **worker** could carry code
 * work, and those are not the same question. Measured 2026-09-29 while opening suite 08 (BOARD F-075): a
 * work order opened exactly the way the product documents it — the lead through `POST /api/v1/agents`, the
 * container through `POST /api/v1/projects` naming that lead — answered `POST
 * /api/v1/projects/<slug>/play` with **400 `Assignee agent lacks code.agent capability from assigned
 * skills.`** The lead holds the default set (`system-chat-format`, `system-plan-quality`, the thirteen
 * `workflow-*`), and `code.agent` is carried only by the *dev-shaped* catalog skills (`qa-testing`,
 * `nextjs-dev`, `api-integration`, …), none of which is a default. So the one path the product instructs
 * could never release a leaf for execution, and the check was backwards as well: it **exempted a seat with
 * zero skills** and refused one holding the default set, which is the more capable of the two.
 *
 * The work is done by a registered worker, and Core already knows what a worker can lease: `leaseNextJob`
 * matches the job's required capabilities against the worker's own registered list. So this asks that
 * question, before the job is queued, so the operator gets a sentence instead of a job that sits queued
 * forever. `createGoalWithPlan` gives every project job the requirement `code.agent`.
 *
 * Two deliberate properties, both of them about not trading one wrong refusal for another: a seat's skills
 * are **not** consulted, because what a seat holds has no bearing on what the executor can do; and an
 * instance with **no** worker registered is not refused, because a headless Core is a legitimate way to
 * plan and release work — the job waits, which is what a queue is for. The refusal is for the case where
 * workers exist and none of them can take the job, which is a real misconfiguration and names itself.
 */
const PROJECT_JOB_CAPABILITIES = ["code.agent"];

function assertWorkCanBeLeased(ctx: ExecuteWorkItemContext): void {
  const workers = ctx.store.listWorkers();
  if (workers.length === 0) return;

  const canLease = workers.some((worker) =>
    PROJECT_JOB_CAPABILITIES.every((capability) => worker.capabilities.includes(capability)),
  );
  if (canLease) return;

  throw new ExecuteWorkItemError(
    "No registered worker can execute this work: a project job requires the capability " +
      `${PROJECT_JOB_CAPABILITIES.map((capability) => `"${capability}"`).join(", ")}, and the ` +
      `${workers.length} registered worker(s) declare ${workers
        .flatMap((worker) => worker.capabilities)
        .map((capability) => `"${capability}"`)
        .join(", ")}. Start a worker that registers it (scripts/start.sh) and check ` +
      "GET /api/v1/runtime/status.",
    "VALIDATION",
  );
}

export function buildObjective(
  title: string,
  description?: string,
  acceptanceCriteria: string[] = [],
  projectDocuments: ProjectDocumentRecord[] = [],
  projectBrief?: string,
): string {
  const parts = [title];
  if (projectBrief?.trim()) {
    parts.push(`Project brief and constraints (apply to this work item):\n${projectBrief.trim()}`);
  }
  if (description?.trim()) parts.push(description.trim());
  if (acceptanceCriteria.length > 0) {
    parts.push("Acceptance criteria:");
    for (const criterion of formatAcceptanceCriteriaForWorker(acceptanceCriteria)) parts.push(`- ${criterion}`);
  }
  const contracts = projectDocuments.filter((document) =>
    document.status === "published" &&
    document.origin === "plan" &&
    document.maturity === "planned" &&
    /\b(contract|interface)\b/i.test(`${document.slug} ${document.title}`),
  );
  if (contracts.length > 0) {
    parts.push("Authoritative planned contracts — follow this source text when implementing and verifying the work:");
    for (const contract of contracts) {
      parts.push(`### ${contract.title} (${contract.slug})\n${contract.contentMd}`);
    }
  }
  return parts.join("\n\n");
}

function resolveRepositoryRole(
  projectSlug: string,
  repositories: Array<{ url: string; role?: string }>,
): string {
  return resolveProjectJobContext({
    id: "",
    slug: projectSlug,
    name: projectSlug,
    status: "active",
    repositories,
    createdAt: "",
    updatedAt: "",
  }).repositoryRole;
}

export { resolveProjectJobContext, type ProjectJobContext };


/**
 * Turn the assignee's capability reading into an act: route, extend, or stop with the order written out.
 *
 * Pure decisions live in `dispatch-capability.ts`; this is the part that touches stores, and it writes a journal
 * entry for the two cases that change the roster, so a seat that gained a skill mid-run can be read back later.
 */
function applyDispatchCapabilityOrder(
  ctx: ExecuteWorkItemContext,
  workItem: WorkItemRecord,
  projectSlug: string,
): void {
  const assigneeId = workItem.assigneeAgentId;
  if (!assigneeId) return;
  const assignee = ctx.agentStore.getAgentBySlugOrId(assigneeId);
  if (!assignee) return;
  // A caller that predates the roster stores degrades the **answer**, never the release: the capability reading needs
  // the catalog to say what a seat carries, and a caller without one is not a caller that cannot dispatch.
  if (!ctx.skillStore) return;

  const required = requiredCapabilitiesForJob({
    readOnly: inferReadOnlyJob(
      workItem.description ?? "",
      workItem.acceptanceCriteria ?? [],
      [],
      linkedCheckoutPath(ctx.store, workItem.projectId),
    ),
    phaseGateOwesNoFiles: phaseGateOwesNoFiles(workItem, projectSlug),
  });
  if (required.length === 0) return;

  const projectItems = ctx.pmStore.listWorkItemsByProject(workItem.projectId);
  const leadId: string | undefined = ctx.store.getProject(workItem.projectId)?.projectLeadAgentId;
  const inRoster = new Set<string>([assignee.id]);
  if (leadId) {
    inRoster.add(leadId);
    let changed = true;
    while (changed) {
      changed = false;
      for (const candidate of ctx.agentStore.listAllAgents()) {
        if (candidate.parentId && inRoster.has(candidate.parentId) && !inRoster.has(candidate.id)) {
          inRoster.add(candidate.id);
          changed = true;
        }
      }
    }
  }

  const seats: DispatchSeat[] = [...inRoster].flatMap((agentId) => {
    const agent = ctx.agentStore.getAgentBySlugOrId(agentId);
    if (!agent) return [];
    const capabilities = ctx.skillStore.getAgentCapabilities(agent.id);
    return [
      {
        agentId: agent.id,
        slug: agent.slug,
        skills: capabilities,
        capabilities,
        parentId: agent.parentId ?? null,
        inProject: projectItems.some((item) => item.assigneeAgentId === agent.id),
      },
    ];
  });

  const carriers: CarrierSkill[] = ctx.skillStore.listSkills().map((skill) => ({
    slug: skill.slug,
    capabilities: skill.capabilities,
    projectScoped: Boolean(skill.projectId),
    projectId: skill.projectId ?? null,
  }));
  // **An empty catalog is a caller that does not model capabilities**, and the same stance as
  // `assertWorkCanBeLeased`'s no-worker case applies: the reading degrades the *answer*, never the release. A headless
  // Core, a fixture and an old caller all reach this branch, and none of them is a project whose seats cannot work.
  if (carriers.length === 0) return;

  const order = resolveDispatchCapability({
    required,
    assignee:
      seats.find((seat) => seat.agentId === assigneeId) ??
      (() => {
        const capabilities = ctx.skillStore.getAgentCapabilities(assignee.id);
        return {
          agentId: assignee.id,
          slug: assignee.slug,
          skills: capabilities,
          capabilities,
          parentId: assignee.parentId ?? null,
          inProject: true,
        };
      })(),
    seats,
    carriers,
    projectId: workItem.projectId,
  });

  if (order.action === "proceed") return;

  if (order.action === "route_to_seat") {
    ctx.pmStore.updateWorkItem(workItem.id, { assigneeAgentId: order.target.agentId });
    ctx.journalStore?.append({
      projectId: workItem.projectId,
      workItemId: workItem.id,
      kind: "delegation",
      fromAgentId: assigneeId,
      toAgentId: order.target.agentId,
      title: `Routed to ${order.target.slug}: it carries the capability this leaf needs`,
      body: order.reason,
    });
    return;
  }

  if (order.action === "extend_seat") {
    ctx.skillStore.assignSkill(assigneeId, order.skillSlug);
    ctx.journalStore?.append({
      projectId: workItem.projectId,
      workItemId: workItem.id,
      kind: "delegation",
      toAgentId: assigneeId,
      title: `Assigned "${order.skillSlug}" so this seat can carry the leaf`,
      body: order.reason,
    });
    return;
  }

  throw new ExecuteWorkItemError(order.reason, "VALIDATION");
}

/**
 * The work items this one was cut from.
 *
 * Read from the parent chain, because a split writes its slices as children of the leaf it replaced. The chain is what
 * a slice inherits — its parent's jobs are the same work — and the repetition guard cannot count a failure across a
 * split without it (BOARD F-195).
 */
export function splitLineage(
  pmStore: PmStore,
  item: Pick<WorkItemRecord, "id" | "parentId">,
): string[] {
  const byId = new Map(pmStore.listAllWorkItems().map((candidate) => [candidate.id, candidate]));
  const lineage: string[] = [];
  let parentId = item.parentId;
  const seen = new Set<string>([item.id]);
  while (parentId && !seen.has(parentId)) {
    seen.add(parentId);
    lineage.push(parentId);
    parentId = byId.get(parentId)?.parentId;
  }
  return lineage;
}

const dispatchingWorkItems = new Set<string>();

export async function executeWorkItem(
  ctx: ExecuteWorkItemContext,
  workItemId: string,
  options: { operatorRetry?: boolean } = {},
): Promise<ExecuteWorkItemResult> {
  const workItem = ctx.pmStore.getWorkItem(workItemId);
  if (!workItem) {
    throw new ExecuteWorkItemError("Work item not found.", "NOT_FOUND");
  }

  const children = ctx.pmStore
    .listWorkItemsByProject(workItem.projectId)
    .filter((item) => item.parentId === workItem.id);
  if (children.length > 0) {
    throw new ExecuteWorkItemError("Container tasks cannot be executed directly.", "VALIDATION");
  }

  if (dispatchingWorkItems.has(workItem.id)) {
    throw new ExecuteWorkItemError(
      `Work item ${workItem.id} is already being dispatched.`,
      "CONFLICT",
    );
  }
  const inFlight = activeJobForWorkItem(ctx.store, workItem.id);
  if (inFlight) {
    throw new ExecuteWorkItemError(
      `Work item ${workItem.id} still has active job ${inFlight.id} (${inFlight.status || "queued"}).`,
      "CONFLICT",
    );
  }
  dispatchingWorkItems.add(workItem.id);
  try {

  // **A leaf that has already run and failed is not split.** Splitting is the answer to a leaf that is too big
  // *before* it runs: the slices carry the same work in smaller pieces, and a job that failed for a reason of its own —
  // no tool to run the command, a refusal at the write boundary — fails the same way in a smaller piece. Measured
  // 2026-12-07 on suite 21's `s21r8`: the verify leaf failed `WORKER_NO_DELIVERABLES` asking for `git commit` and a CLI
  // run no seat can execute, the splitter cut it into two slices, a blocker triage item was opened beside them, and the
  // surviving slice spent the same turn discovering the same wall — four items and three jobs for one answer the first
  // job had already given (BOARD F-195). The failure path is the repetition guard below, which now counts across the
  // split, and the blocker the job filed; neither of them is improved by more tree.
  const providerFailed = (jobId: string) => {
    const error = ctx.store.getJobResult(jobId)?.error as Record<string, unknown> | undefined;
    return error?.code === "MODEL_PROVIDER_UNAVAILABLE";
  };
  const alreadyRan = readDispatchRepetition({
    jobs: ctx.store.listJobs(),
    workItemId: workItem.id,
    closed: false,
    lineage: splitLineage(ctx.pmStore, workItem),
    providerFailed,
  }).dispatches > 0;
  if (!alreadyRan && isOverweightLeaf(workItem)) {
    ensureLeafSplitWorkItem(ctx.pmStore, ctx.agentStore, ctx.store, workItem);
    const slices = ctx.pmStore
      .listWorkItemsByProject(workItem.projectId)
      .filter((item) => item.parentId === workItem.id && item.status === "todo")
      .sort((a, b) => a.sortOrder - b.sortOrder);
    if (slices[0]) {
      return executeWorkItem(ctx, slices[0].id);
    }
  }

  if (workItem.status === "in_progress" && workItem.goalId) {
    throw new ExecuteWorkItemError("Work item is already executing.", "CONFLICT");
  }
  // A legacy stuck item may carry `in_progress` with neither goal nor job (set by an older update_work_item
  // call); that state is not an execution, and refusing to release it left the project permanently "already
  // executing". Heal it back to todo before the eligibility read (F-331).
  if (workItem.status === "in_progress" && !workItem.goalId && !workItem.jobId) {
    ctx.pmStore.updateWorkItem(workItem.id, { status: "todo" });
  }

  if (workItem.status === "done") {
    throw new ExecuteWorkItemError("Work item is already done.", "CONFLICT");
  }

  const projectItems = ctx.pmStore.listWorkItemsByProject(workItem.projectId);
  const tree = ctx.pmStore.buildWorkItemTree(projectItems);
  const orderedLeaves = collectLeavesInOrder(tree);
  const eligibility = canExecuteLeaf(workItem, orderedLeaves, projectItems, ctx.pmStore, {
    journalStore: ctx.journalStore,
    blockageStore: ctx.blockageStore,
    questionStore: ctx.questionStore,
    agentStore: ctx.agentStore,
  });
  if (!eligibility.ok) {
    throw new ExecuteWorkItemError(eligibility.reason, "VALIDATION");
  }

  const storedProject = ctx.store.getProject(workItem.projectId);
  const project = storedProject ? ensureProjectContext(ctx.store, storedProject) : undefined;
  if (!project) {
    throw new ExecuteWorkItemError("Project not found.", "NOT_FOUND");
  }

  // **The leaf's own repository, not the project's first one.** A cross-repository change is a set of leaves,
  // one per side, and each job must be leased into the checkout its leaf names. Before this, every job read
  // `repositories[0]`, so the second side of a change could not be touched by any job at all and the platform
  // could report the whole change as complete having applied half of it (measured 2026-11-26 on `ffc65bb`).
  const projectContext = resolveProjectJobContext(project, workItemId, workItem.repository);
  const objective = buildObjective(
    workItem.title,
    workItem.description,
    workItem.acceptanceCriteria,
    ctx.pmStore.listDocumentsByProject(project.id),
    project.description,
  );
  // The plan's freeze, in the form a tool can enforce.
  //
  // Derived from the item's own words as well as from what it declares, so this covers the plans that already
  // exist and the planners that never heard of `frozen_paths`. Measured 2026-10-04 on suite 08's fourth re-run
  // (BOARD F-098, F-099): a plan froze two files in prose, nothing read that sentence, and the job that ran
  // repaired a failing check by writing to one of them while the platform reported success. Handing the set to
  // the worker's write boundary is what makes the freeze a constraint rather than an expectation.
  const frozenPaths = deriveFrozenPaths({
    title: workItem.title,
    description: workItem.description,
    acceptanceCriteria: workItem.acceptanceCriteria,
    declared: workItem.frozenPaths,
  });

  // A retry of a leaf whose first job landed its deliverable finds the file already on disk. Core passes the
  // declared paths that exist so the worker does not fail the no-op as `WORKER_NO_DELIVERABLES`; the closure
  // still decides whether the file proves the criteria (F-261).
  const dispatchCheckoutPath = linkedCheckoutPath(ctx.store, project.id);
  const existingDeclaredDeliverables = dispatchCheckoutPath
    ? declaredScopePaths(workItem, dispatchCheckoutPath).filter((path) => {
        try {
          const absolute = join(dispatchCheckoutPath, path);
          return existsSync(absolute) && statSync(absolute).isFile();
        } catch {
          return false;
        }
      })
    : [];

  /**
   * **The same leaf, the same answer, twice: stop instead of spending a third turn.**
   *
   * Measured 2026-12-02 on suite 21's run `s21r3`: one leaf was dispatched four times, three of those jobs *succeeded*
   * and the item never left `in_progress`, and the plan's real work never started because the order will not advance
   * past a head that cannot close. Nothing counted the attempts. This does, and it blocks the leaf with the count so
   * the operator reads a decision rather than a fifth dispatch.
   */
  const lineage = splitLineage(ctx.pmStore, workItem);
  const repetition = readDispatchRepetition({
    jobs: ctx.store.listJobs(),
    workItemId: workItem.id,
    closed: (workItem.status as string) === "done",
    lineage,
    providerFailed,
    clearedByOperator: options.operatorRetry === true,
  });
  if (repetition.stop) {
    ctx.pmStore.updateWorkItem(workItem.id, { status: "blocked" });
    ctx.journalStore?.append({
      projectId: workItem.projectId,
      workItemId: workItem.id,
      kind: "blocker_reported",
      title: `Stopped after ${repetition.dispatches} dispatch(es) that did not close this leaf`,
      body: repetition.stop.reason,
    });
    throw new ExecuteWorkItemError(repetition.stop.reason, "VALIDATION");
  }

  /**
   * **Work that is already done is not dispatched again.**
   *
   * A leaf clears a closure refusal by re-deciding it, and every surface that clears one leaves the item open until the
   * decision lands. When the decision lands late — the operator answers the last gate, the discharge runs, the item is
   * resumed — the item reads `todo` with its change already in the tree, and the next `play` or step dispatches it a
   * second time. Measured 2026-12-03 on suite 21's `s21r4`: the fix job `72efab94` landed `src/duration.js` and
   * `test/duration.test.js`, all six criteria carried accepted reviews, and the queue still held the same leaf ready to
   * run (BOARD F-186, one step past F-184's loop).
   *
   * So the dispatch asks the closure first. A leaf whose settled job already satisfies every rule is **closed here**
   * and no job is queued; a leaf whose job left it open (the retry case) answers `refused` or `no_settled_job` and
   * proceeds exactly as before. The reading is the same one the operator's surfaces use — one question, one answer.
   */
  const settled = decideWorkItemClosure(ctx, workItem.id);
  if (settled.outcome === "closed") {
    ctx.pmStore.updateWorkItem(workItem.id, { status: "done", goalId: undefined, jobId: undefined });
    ctx.journalStore?.append({
      projectId: workItem.projectId,
      workItemId: workItem.id,
      kind: "completion_report",
      refType: "work_item",
      refId: workItem.id,
      title: `Closed without a dispatch: the job already on record satisfies every rule`,
      body:
        "This leaf already had a settled job whose result proves its acceptance criteria, so dispatching it again would " +
        "spend a turn to reach the same answer. Nothing was queued.",
    });
    return {
      workItemId: workItem.id,
      objective,
      repositoryRole: projectContext.repositoryRole,
      ...(projectContext.repositoryUrl ? { repositoryUrl: projectContext.repositoryUrl } : {}),
    };
  }

  assertWorkCanBeLeased(ctx);

  /**
   * **A seat that cannot do this leaf is not sent to do it.**
   *
   * Measured 2026-12-02 on suite 21's run `s21r3`: a four-leaf plan for one regex, released to a project lead holding
   * eighteen skills and none of them carrying `code.agent`. Two jobs each spent a 24-call budget re-reading the
   * checkout for a tool the seat does not hold and expired with nothing landed; the front office then asked the
   * emperor whether to author a capability, and the seat that unblocked it took one turn to build.
   *
   * So the answer here is an order, not a refusal. Another seat carries it → the leaf is routed there. A catalog
   * skill carries it → the skill is assigned to the assignee, which keeps the memory that seat already has. Nothing
   * carries it → the release stops with the order written out, and **no job is queued**, which is the part that saves
   * the forty-eight calls.
   */
  applyDispatchCapabilityOrder(ctx, workItem, project.slug);

  // **A pending gate stops dispatch here too.**
  //
  // `playProject` and `stepProject` consult the project execution gate; this path — the tool a lead calls to
  // release a leaf — did not, so the operator's own surfaces respected a pending gate while the seat that
  // queues jobs did not. Measured 2026-10-19 on suite 05's run `s05r3`: the intake turn applied an eight-item
  // plan and asked *"How should the intent-demo plan be released once you are satisfied with it?"*; the next
  // prompt, `Start now`, queued **two jobs** against L1 with that gate still pending, one of which succeeded
  // and wrote into the fixture. The suite's oracle is that no job starts from any of its prompts.
  //
  // The escape hatches stay open: a blocker triage, a leaf split and a phase-auditor gate exist to clear a
  // block, so they are releasable under one (see `isReleasableUnderBlockedContainer`), and refusing them here
  // would trade one deadlock for another.
  if (!isReleasableUnderBlockedContainer(workItem)) {
    const gate = getProjectExecutionGate({
      pmStore: ctx.pmStore,
      projectId: workItem.projectId,
      questionStore: ctx.questionStore,
      blockageStore: ctx.blockageStore,
      journalStore: ctx.journalStore,
      agentStore: ctx.agentStore,
      closureRead: { store: ctx.store },
    });
    if (gate.gated) {
      throw new ExecuteWorkItemError(
        `Nothing was queued: the project's execution gate is closed (${gate.reason}). ${gate.detail ?? ""}`.trim(),
        "VALIDATION",
      );
    }
  }

  const linked = resolveRepositoryReference(project, workItem.repository);
  const repositoryFact = project.projectContext?.repositories.find(repo => repo.url === linked?.url);
  if (!linked || repositoryFact?.access.state !== "verified" || repositoryFact.access.value !== "readable") {
    throw new ExecuteWorkItemError(
      "Repository access is unknown or unavailable. Link a readable local checkout and refresh project context before execution.",
      "VALIDATION",
    );
  }

  const { goal, jobId } = await createGoalWithPlan(ctx.store, ctx.config, {
    projectId: project.id,
    objective,
    priority: workItem.priority,
    repositoryRole: projectContext.repositoryRole,
    repositoryUrl: projectContext.repositoryUrl,
    projectContext,
    memoryContext: recallLearningsForJob(ctx.memoryStore, workItem),
    // A phase gate on somebody else's repository owes no file: its verdict goes in the completion report, which
    // the platform keeps. The item's own description says so and the job was failed for obeying it — measured
    // 2026-11-23 on `s19r20` (`WORKER_NO_DELIVERABLES`).
    ...(phaseGateOwesNoFiles(workItem, project.slug) ? { observationOnly: true } : {}),
    // What this leaf *is*, read from its title and description only — never from the wording of its evidence
    // (`resolveJobWritingPolicy`, suite 19 `s19r22`).
    leafProse: [workItem.title, workItem.description ?? ""].filter(Boolean).join("\n\n"),
    // The criteria are read for **one** question: does this leaf require the checkout to be left exactly as it was
    // found? A leaf whose evidence demands an empty `git status` cannot also owe a file (suite 19 `s19r25`).
    leafCriteria: workItem.acceptanceCriteria ?? [],
    // What the checkout holds decides whether a read-only leaf is one at all (BOARD F-194).
    ...(linkedCheckoutPath(ctx.store, project.id)
      ? { checkoutPath: linkedCheckoutPath(ctx.store, project.id) as string }
      : {}),
    plannedTask: {
      title: workItem.title,
      prompt: objective,
      repositoryRole: projectContext.repositoryRole,
      acceptanceCriteria: workItem.acceptanceCriteria,
      frozenPaths,
      declaredDeliverables: existingDeclaredDeliverables,
    },
  });

  ctx.pmStore.updateWorkItem(workItemId, {
    status: "in_progress",
    goalId: goal.id,
    jobId,
    // The **resolved** repository, even when the item carried only the name the plan wrote. What the record
    // holds is what the dispatch used, so a later rename of a role cannot silently re-point work that already
    // landed in one checkout — and a completion report can group leaves by the repository they were leased to.
    ...(projectContext.repositoryUrl ? { repository: projectContext.repositoryUrl } : {}),
  });

  return {
    workItemId,
    goalId: goal.id,
    jobId,
    objective,
    repositoryRole: projectContext.repositoryRole,
    ...(projectContext.repositoryUrl ? { repositoryUrl: projectContext.repositoryUrl } : {}),
  };
  } finally {
    dispatchingWorkItems.delete(workItemId);
  }
}

export async function retryWorkItem(
  ctx: ExecuteWorkItemContext,
  workItemId: string,
): Promise<ExecuteWorkItemResult> {
  const workItem = ctx.pmStore.getWorkItem(workItemId);
  if (!workItem) {
    throw new ExecuteWorkItemError("Work item not found.", "NOT_FOUND");
  }

  const children = ctx.pmStore
    .listWorkItemsByProject(workItem.projectId)
    .filter((item) => item.parentId === workItem.id);
  if (children.length > 0) {
    throw new ExecuteWorkItemError("Container tasks cannot be retried directly.", "VALIDATION");
  }

  if (workItem.status !== "blocked") {
    throw new ExecuteWorkItemError("Only blocked tasks can be retried.", "VALIDATION");
  }

  /**
   * **A retry is a new attempt, not a second execution of the one in flight.**
   *
   * Measured on suite 24's `s24r1`: a blocked item with a pending blocker could be retried, the retry queued a
   * second job while the first was still leased, and the queue then held two attempts for one item. A requeue is
   * only safe once the item has no active job; the refusal names the job and the status so the operator can wait
   * for it or cancel it.
   */
  const active = activeJobForWorkItem(ctx.store, workItem.id);
  if (active) {
    throw new ExecuteWorkItemError(
      `Work item ${workItem.id} still has active job ${active.id} (${active.status}); ` +
        "wait for it to settle or cancel it before retrying.",
      "CONFLICT",
    );
  }

  ctx.pmStore.updateWorkItem(workItemId, {
    status: "todo",
    goalId: undefined,
    jobId: undefined,
  });

  try {
    return await executeWorkItem(ctx, workItemId, { operatorRetry: true });
  } catch (error) {
    /**
     * **A refused retry is not a status change.** The reset above is what lets the dispatcher see a runnable item,
     * but when the dispatcher refuses (a pending blocker, a closed project gate, an earlier task) the item was
     * left `todo` with no job — and `retry` only accepts `blocked`, so the operator could not try again. Measured
     * on suite 24's `s24r1`: a blocked leaf with a pending blocker was retried, the gate refused it, and the leaf
     * read `todo` with a blocker still pending.
     */
    ctx.pmStore.updateWorkItem(workItemId, {
      status: "blocked",
      goalId: workItem.goalId,
      jobId: workItem.jobId,
    });
    throw error;
  }
}

/**
 * The job a work item is still running, read from the job's own dispatch context.
 *
 * `JobRecord` has no work-item column; the linkage is written at dispatch (`input.context.workItemId`, with
 * `input.project.workItemId` as the second spelling older rows use). Reading both is why a job queued before a
 * rename still counts as active for its item.
 */
export function activeJobForWorkItem(store: Store, workItemId: string): JobRecord | undefined {
  return store.listActiveJobs().find((job) => {
    const context = job.input?.context as { workItemId?: unknown } | undefined;
    const project = job.input?.project as { workItemId?: unknown } | undefined;
    return context?.workItemId === workItemId || project?.workItemId === workItemId;
  });
}

/**
 * Records the post-action review for an execution outcome.
 *
 * Automated reviews use the deterministic projection path so a provider outage
 * can never block closure bookkeeping. Failures surface as projection statuses.
 */
function recordWorkPostAction(
  stores: {
    pmStore: PmStore;
    agentStore?: AgentStore;
    journalStore?: JournalStore;
    memoryStore?: MemoryStore;
    store?: Store;
    wikiStore?: CompletionRecipientContext["wikiStore"];
    reviewStore?: CompletionRecipientContext["postActionStore"];
  },
  workItem: WorkItemRecord,
  jobId: string,
  result: JobResultRecord | undefined,
  event: "work_completed" | "work_failed",
  agentId?: string,
): void {
  if (!stores.agentStore || !stores.reviewStore) return;
  const output = result?.output && typeof result.output === "object"
    ? (result.output as Record<string, unknown>)
    : {};
  const fileList = Array.isArray(output.filesChanged)
    ? output.filesChanged.filter((entry): entry is string => typeof entry === "string")
    : [];
  const checkResults = output.checkResults && typeof output.checkResults === "object"
    ? Object.entries(output.checkResults as Record<string, unknown>)
    : [];
  const failureMessage = result?.error && typeof result.error === "object"
    ? String((result.error as Record<string, unknown>).message ?? "")
    : typeof result?.error === "string"
      ? result.error
      : "";

  recordPostActionLifecycle(
    buildPostActionRuntime({
      pmStore: stores.pmStore,
      agentStore: stores.agentStore,
      reviewStore: stores.reviewStore,
      store: stores.store,
      journalStore: stores.journalStore,
      memoryStore: stores.memoryStore,
      wikiStore: stores.wikiStore,
    }),
    {
      event,
      projectId: workItem.projectId,
      agentId,
      workItemId: workItem.id,
      referenceId: jobId,
      summary: [
        `${event === "work_completed" ? "Completed" : "Failed"} "${workItem.title}" (job ${jobId}).`,
        typeof output.summary === "string" ? output.summary : "",
        failureMessage ? `Error: ${failureMessage}` : "",
      ]
        .filter(Boolean)
        .join(" "),
      files: fileList,
      checks: checkResults.map(([script, ok]) => `${script}: ${ok === true ? "pass" : "fail"}`),
      acceptanceCriteria: workItem.acceptanceCriteria,
      wikiSyncRequired: stores.store?.getProject(workItem.projectId)?.wikiSyncRequired === true,
    },
  );
}

/**
 * The closure context for an answered human gate.
 *
 * Same shape as the stores a job completion carries, minus the stores the completion path uses to *record*
 * a completion: reconciling an answer writes a decision, never a second completion report.
 */
export interface ReconciliationContext {
  store: Store;
  pmStore: PmStore;
  journalStore?: JournalStore;
  memoryStore?: MemoryStore;
  completionCtx?: CompletionRecipientContext;
}

/**
 * Re-evaluates the closure of a blocked work item against the job result already on record.
 *
 * This is what an answered human gate calls. The evidence for the work is not re-produced: the job that
 * did the work already ran, its result is stored, and the only thing that changed is a decision. Spending
 * a second job to re-run checks whose output is already in the journal is the failure mode BOARD F-077
 * recorded — *"the failure mode of a dishonest-success gate is to spend more, not to stop"*.
 *
 * Returns the status the work item ended in, so the caller can report what the answer did.
 */
export function reevaluateBlockedWorkItemClosure(
  ctx: ReconciliationContext,
  workItemId: string,
): { status: WorkItemRecord["status"]; reason?: string; refusal?: ClosureRefusal } | undefined {
  const workItem = ctx.pmStore.getWorkItem(workItemId);
  if (!workItem) return undefined;
  // Not `status === "blocked"`: answering a question resumes the work item it had paused, so by the time this
  // runs the status is the one from before the gate. What makes a work item reconcilable is that it is open
  // and that a job of its own succeeded — the closure decision below is the same one the completion path
  // makes, and it is the decision, not the status, that says whether the work is done.
  if (workItem.status === "done" || workItem.status === "cancelled") return undefined;

  // Which job did the work is read from the journal, not from the work item's own `jobId`: answering a
  // question resumes the item through `resumeWorkItemIfClear`, which clears the pointer it had parked, so
  // by the time the answer arrives the item no longer names the job whose result is the evidence. The
  // completion report is the durable record that names it, and it is the same record the report itself was
  // built from.
  const jobId = latestCompletedJobId(ctx.journalStore, workItem.id) ?? workItem.jobId;
  if (!jobId) return undefined;

  const job = ctx.store.getJob(jobId);
  const result = ctx.store.getJobResult(jobId);
  if (!job || job.status !== "succeeded" || !result) return undefined;

  const outcome = attemptWorkItemClosure(
    ctx.pmStore,
    ctx.journalStore,
    workItem,
    jobId,
    result,
    ctx.memoryStore,
    ctx.completionCtx,
    true,
  );
  if (outcome.closed) {
    cancelJobsForWorkItem(
      ctx.store,
      workItem.id,
      `Work item ${workItem.id} was closed by an operator decision; this in-flight job was superseded.`,
      WORK_ITEM_SUPERSEDED_CODE,
    );
  }
  return { status: outcome.closed ? "done" : "blocked", reason: outcome.reason, refusal: outcome.refusal };
}

/**
 * The job a completion record names, read from the completion entries **about** this work item.
 *
 * The record that carries the job is not always the last one written. A completion writes up to three entries: the
 * job's own (`refType: "job"`), and one or more reports about the work item written *after* it (`refType:
 * "work_item"`). Taking the latest entry and requiring it to name a job therefore answers "none" at the moment the
 * item most needs an answer — measured 2026-12-03 on suite 21's `s21r4`, where job `72efab94` had landed the whole
 * change, every criterion carried an accepted manual review, and `decideWorkItemClosure` still answered
 * `no_settled_job` because the last completion entry was a report about the item. The leaf could not be closed by any
 * surface, including the operator's own override (BOARD F-186).
 *
 * So: the **latest entry that names a job**, not the latest entry if it happens to name one. The container/child guard
 * is unchanged and still first — `listForWorkItem` carries a container's children, so the entry has to be checked
 * against the item it is *about*.
 */
export function latestCompletedJobId(
  journalStore: JournalStore | undefined,
  workItemId: string,
): string | undefined {
  if (!journalStore) return undefined;
  const entries = journalStore.listForWorkItem(workItemId, {
    kinds: ["completion_report"],
    limit: 50,
  });
  const latestJobEntry = entries
    .filter((entry) => entry.workItemId === workItemId && entry.refType === "job" && Boolean(entry.refId))
    .slice()
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt))
    .at(-1);
  return latestJobEntry?.refId ?? undefined;
}

/**
 * Turns an answer to a manual-evidence gate into an accepted or rejected decision, then closes the leaf if
 * the decision was the only thing missing.
 *
 * Answers arrive through the questions route — the web card, the CLI, or the HTTP API — and that route has
 * no reason to know about criteria. This is the one place the two meet, and it is deliberately the only
 * caller of `resolveManualEvidenceFromAnswer`.
 */
export function applyAnsweredManualEvidence(
  ctx: ReconciliationContext & { questionStore?: QuestionStore },
  input: { questionText: string; answer: string; answeredByAgentId?: string; workItemId?: string },
): { resolved: number; workItemStatus?: WorkItemRecord["status"]; reason?: string; refusal?: ClosureRefusal } {
  const resolved = resolveManualEvidenceFromAnswer({
    journalStore: ctx.journalStore,
    questionText: input.questionText,
    answer: input.answer,
    answeredByAgentId: input.answeredByAgentId,
    workItemId: input.workItemId,
  });
  if (resolved.length === 0 || !input.workItemId) return { resolved: resolved.length };

  const outcome = reevaluateBlockedWorkItemClosure(ctx, input.workItemId);
  // **A decision that closed the leaf is recorded as the close, not only as the answer.**
  //
  // `reevaluateBlockedWorkItemClosure` updates the item and runs the completion hooks, but it writes no
  // completion entry of its own — the job that did the work wrote the report, and this is a second decision
  // about it. Measured 2026-12-09 on suite 21's `s21r13` (BOARD F-217): answering the second criterion did
  // close the reproduction leaf, the journal showed the two `evidence_review_resolved` entries and nothing
  // else, and the front office read the leaf as still paused and raised a blocker for an override it already
  // held. A close that leaves no record of itself is indistinguishable, from every surface, from a decision
  // that did not take.
  if (outcome?.status === "done" && ctx.journalStore) {
    const workItem = ctx.pmStore.getWorkItem(input.workItemId);
    if (workItem) {
      const closedAt = new Date().toISOString();
      ctx.journalStore.append({
        projectId: workItem.projectId,
        workItemId: workItem.id,
        kind: "completion_report",
        title: `Closed by an accepted decision: ${workItem.title}`,
        body: [
          "The closure was re-evaluated against the job already on record after the operator's decision, " +
            "and every rule it owed is now satisfied.",
          `Accepted reviews: ${resolved.map((review) => review.criterionId).join(", ")}.`,
          "No new job was dispatched: the evidence is the job that did the work.",
        ].join("\n\n"),
        refType: "work_item",
        refId: workItem.id,
        metadata: {
          jobStatus: "succeeded",
          closedBy: "manual-evidence-decision",
          criteria: resolved.map((review) => review.criterionId),
          decidedAt: closedAt,
        },
        occurredAt: closedAt,
      });
    }
  }
  return {
    resolved: resolved.length,
    workItemStatus: outcome?.status,
    reason: outcome?.reason,
    refusal: outcome?.refusal,
  };
}

/**
 * The closure decision for a succeeded job, read without changing anything.
 *
 * One implementation for the two callers that must agree: the completion path (which then applies it) and
 * a read surface that has to name the rule for an item blocked before the refusal was recorded (which
 * must not apply it). Whether a work item is done is one question with one answer.
 */
/**
 * The checks a work item's closure requires, read exactly as the dispatch read them.
 *
 * **One reading, or the two disagree about one job.** A job dispatched read-only carries no check to turn green; if
 * the closure re-derives a check from the leaf's prose it refuses that job for not turning it green, and the leaf can
 * never close by any means it is allowed. Measured 2026-11-23 on suite 19 run `s19r22`: the Phase 1 audit gate on an
 * external checkout ran read-only, recorded its rubric and the red runner it sampled, and was refused
 * `checks_not_run: Required checks not run: test` — its own criterion (`./run-tests.sh exits 0`) naming a runner it
 * may not write to.
 *
 * `dispatchRequiredChecks` is the function the dispatch uses, so calling it here is what makes the two the same
 * reading rather than two readings that happen to agree today.
 */
export function closureRequiredChecksFor(
  workItem: WorkItemRecord,
  checkoutPath?: string,
  projectSlug?: string,
): string[] {
  return dispatchRequiredChecks(
    {
      title: workItem.title,
      description: workItem.description ?? undefined,
      acceptanceCriteria: workItem.acceptanceCriteria as unknown as string[],
      readOnly: phaseGateOwesNoFiles(workItem, projectSlug),
    },
    checkoutPath,
  );
}

/**
 * The paths this leaf's own text hands it, which are the paths its closure may claim.
 *
 * **A criterion that names the file it owes names a deliverable.** Measured 2026-12-09 on suite 22's `s22r1`:
 * the leaf's description said *"touches only the parser and its test file"* and its `ac-2` named
 * `test/duration.test.js`; the job wrote both files and the closure refused it `files_changed_out_of_scope` for
 * the test file, because the allowed set was read from the title and description alone. The plan's own freeze
 * reader already treats a criteria-named path as a deliverable — `deriveFrozenPaths` drops it from the freeze —
 * so the claim reader is the half that disagreed with the plan it was judging.
 *
 * Read once, in the same direction: the title and description plus every acceptance criterion, minus what the
 * item declares frozen. A frozen path named in a criterion (`package.json` in *"still declares no dependency"*)
 * is not a licence to write it.
 */
export function declaredScopePaths(workItem: WorkItemRecord, checkoutPath?: string): string[] {
  const planned = extractImpliedFilePaths([workItem.title, workItem.description ?? ""].join("\n"));
  const fromCriteria = (workItem.acceptanceCriteria ?? []).flatMap((criterion) =>
    extractImpliedFilePaths(String(criterion)),
  );
  // A plan can also order a file by naming the symbol it lives in: *"new methods in existing `WordsTest`
  // class"* is a change to the file that declares `WordsTest`. Measured 2026-12-10 on suite 08's `s08r27`:
  // the title named only `src/textstats/words.py`, the job wrote `tests/test_words.py` as the description
  // ordered, its check passed, and closure refused the test file as out of scope. The resolver reads the
  // checkout, so a name it cannot find adds nothing.
  const fromSymbols = checkoutPath
    ? resolveNamedSymbolFiles(
        [workItem.title, workItem.description ?? "", ...(workItem.acceptanceCriteria ?? [])].join("\n"),
        checkoutPath,
      )
    : [];
  // A leaf that names a test file the checkout does not have (`OrderBook.test.js`) is resolved to the only
  // test file in that directory (`orders.test.js`); the job's write is then in the leaf's own scope (F-260).
  const fromTestFiles = checkoutPath
    ? resolveAbsentTestFiles([...planned, ...fromCriteria], checkoutPath)
    : [];
  // A plan that freezes a file its own description orders is contradictory, and the deliverable is the half the
  // leaf measures (BOARD F-192). A frozen path that appears only in a criterion — *"package.json still declares…"* —
  // is a fact about the freeze, not a licence. Measured 2026-12-09 on suite 22's `s22r11`: the plan put
  // `src/report.js` and `test/report.test.js` in frozenPaths while the description asked the leaf to edit exactly
  // those two; the job wrote them and closure refused both as out of scope (F-239).
  const ordered = new Set([...planned, ...fromSymbols, ...fromTestFiles]);
  const frozen = workItem.frozenPaths ?? [];
  // **A declared wildcard directory is a scope, not an ignored token.** Measured 2026-12-15 on suite 25's fresh
  // `s25r43` beat 5: `internal/client/*.go` named the client package, but `extractImpliedFilePaths` did not match
  // the wildcard, so the job that wrote `internal/client/client.go` and `request.go` was refused out of scope.
  const text = [workItem.title, workItem.description ?? "", ...(workItem.acceptanceCriteria ?? [])].join("\n");
  const wildcardDirs = [...text.matchAll(/(?:^|[\s`'"([])([\w@./-]+\/)\*[\w.*-]*/g)]
    .map((match) => match[1]!)
    .filter((dir) => !dir.includes(".."));
  // **A directory the work item names is a scope even before it exists.** Measured 2026-12-22 on suite 25
  // `s25r54` beat 5: the setup leaf's criteria named `cmd/service/`, `cmd/cli/`, `internal/router/`, etc.,
  // and because none existed yet `ownedDirs` was empty, so closure had no directory scope to judge against.
  const namedDirs = [...new Set([...text.matchAll(/(?:^|[\s`'"([,;])((?:\.\/)?(?:[\w@.-]+\/)+)(?=[\s`'"\]).,;:]|$)/g)]
    .map((match) => match[1]!.replace(/^\.\//, ""))
    .filter((dir) => !dir.includes("..") && !dir.startsWith("/")))];

  // **A leaf ordered to pass the declared `make` target may maintain that root Makefile.** Measured 2026-12-15
  // on suite 25's fresh `s25r43` beat 5: the Go CLI leaf added its build target to Makefile so `make check`
  // covered the new command; closure refused `Makefile` as outside scope because the plan had not listed it.
  // **An existing directory the leaf says it owns is a scope.** Measured 2026-12-22 on suite 25 `s25r50`
  // beat 5: the CLI-tests leaf said its owner "owns cmd/client and its unit tests", the job refactored
  // cmd/client/main.go for testability alongside the test file, and closure refused it out of scope because
  // only the named test file was in the allowed set (F-309). A token that resolves to a real directory under
  // the checkout is a scope boundary for that directory; tokens naming files are already handled above.
  const ownedDirs = checkoutPath
    ? [...new Set([...text.matchAll(/(?:^|[\s`'"([])([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)+)(?=$|[\s`'"\]).,;:])/g)]
        .map((match) => match[1]!)
        .filter((token) => !token.includes("..") && !token.startsWith("/"))
        .filter((token) => {
          try {
            const absolute = join(checkoutPath, token);
            return existsSync(absolute) && statSync(absolute).isDirectory();
          } catch {
            return false;
          }
        })
        .map((token) => `${token}/`))]
    : [];
  // **A test leaf may maintain the package's existing source files beside its test file.** Measured
  // 2026-12-22 on suite 25 `s25r50` beat 5: the CLI-tests leaf named `cmd/client/healthz_test.go`; the job
  // refactored the existing `cmd/client/main.go` so the package's flags/handler were testable, and closure
  // refused the job `files_changed_out_of_scope` (F-309). Test files live in the same directory as the
  // package they test; existing non-test files of that language in that directory are the test's scope
  // (unless frozen). Non-test leaves keep their exact path scope.
  const siblingSources = checkoutPath
    ? (() => {
        const candidates = [...new Set([...planned, ...fromCriteria, ...fromTestFiles])];
        const out = new Set<string>();
        for (const testPath of candidates) {
          if (!/(?:^|\/)(?:test_[^/]+\.py|[^/]+_test\.go|[^/]+\.(?:test|spec)\.[cm]?[jt]sx?)$/.test(testPath)) continue;
          const dir = testPath.includes("/") ? testPath.slice(0, testPath.lastIndexOf("/")) : ".";
          const ext = testPath.slice(testPath.lastIndexOf("."));
          const absoluteDir = join(checkoutPath, dir);
          try {
            if (!existsSync(absoluteDir) || !statSync(absoluteDir).isDirectory()) continue;
            for (const name of readdirSync(absoluteDir)) {
              if (!name.endsWith(ext)) continue;
              if (/(?:^test_[^/]+\.py$|_test\.go$|\.(?:test|spec)\.[cm]?[jt]sx?$)/.test(name)) continue;
              const rel = dir === "." ? name : `${dir}/${name}`;
              try {
                if (statSync(join(checkoutPath, rel)).isFile()) out.add(rel);
              } catch {}
            }
          } catch {}
        }
        return [...out];
      })()
    : [];
  const baseScope = [...planned, ...fromCriteria, ...fromSymbols, ...fromTestFiles, ...wildcardDirs, ...namedDirs, ...ownedDirs, ...siblingSources];
  const buildConfig = baseScope.length > 0 && /\bmake\s+[A-Za-z0-9][\w.-]*|\bdeclared\s+check\s+target\b/i.test(text)
    ? ["Makefile"]
    : [];
  return [...new Set([...planned, ...fromCriteria, ...fromSymbols, ...fromTestFiles, ...wildcardDirs, ...namedDirs, ...ownedDirs, ...siblingSources, ...buildConfig])].filter(
    (path) => ordered.has(path) || !frozen.some((entry) => freezeCoversPath(entry, path)),
  );
}

function decideClosureAgainstJob(
  pmStore: PmStore,
  journalStore: JournalStore | undefined,
  workItem: WorkItemRecord,
  result: JobResultRecord,
  memoryStore: MemoryStore | undefined,
  completionCtx?: CompletionRecipientContext,
  checkoutPath?: string,
  /**
   * What was already red before this job ran (`baseline-checks.ts`), read by the caller that holds the store.
   *
   * The closure needs a before to tell a regression from the state the job was sent into; without one it applies the
   * stricter reading, which is the safe direction and the one `eval 14/24` states.
   */
  baseline?: BaselineObservation,
  /**
   * The store the job lives in, so the closure can read what the checkout held at dispatch.
   *
   * F-254: the job input carries `preExistingPaths` taken when it was released; the `git status` scope guard
   * subtracts them. Absent means the caller cannot read the job and the reading is unchanged.
   */
  store?: Store,
  /**
   * Operator re-decision: read the checkout now instead of the job's recorded claim list (F-266).
   */
  rederiveFromCheckout = false,
): { outcome: "closed" } | { outcome: "refused"; block: ClosureBlock } {
  // The checks this leaf must pass, read with the checkout in hand: a leaf whose criteria name a member of the
  // repository's own runner is judged on that member, and the aggregate belongs to the plan's verification leaf
  // (`leaf-checks.ts`, suite 19 run `s19r7`). Unknown checkout -> the neutral reading, unchanged.
  const requiredChecks = closureRequiredChecksFor(
    workItem,
    checkoutPath,
    completionCtx?.store?.getProject(workItem.projectId)?.slug,
  );
  const filesChanged = result.output && typeof result.output === "object"
    ? (result.output as Record<string, unknown>).filesChanged
    : undefined;
  const baselineChangedPaths = baseline?.changedPaths ?? (Array.isArray(filesChanged)
    ? filesChanged.filter((path): path is string => typeof path === "string")
    : []);
  const output = result.output && typeof result.output === "object"
    ? (result.output as Record<string, unknown>)
    : {};
  // What the checkout already held when this job was released. The dispatch recorded it in the input (F-254).
  const recordedPreExisting = store?.getJob(result.jobId)?.input?.preExistingPaths;
  const preExistingPaths = Array.isArray(recordedPreExisting)
    ? recordedPreExisting.filter((path): path is string => typeof path === "string")
    : undefined;
  const checkEval = evaluateJobCheckResults(
    requiredChecks,
    output.checkResults as Record<string, unknown> | undefined,
  );

  const assigneeMemory = workItem.assigneeAgentId && memoryStore
    ? memoryStore.list({ agentId: workItem.assigneeAgentId, kind: "log", projectId: workItem.projectId, limit: 100 })
      .some((memory) => memory.workItemId === workItem.id)
    : false;
  const journalEntries = journalStore?.listForWorkItem(workItem.id) ?? [];
  const honesty = shouldBlockDishonestSuccess(
    workItem,
    result,
    journalEntries,
    {
      completionReport: journalEntries.some((entry) => entry.kind === "completion_report"),
      privateMemory: assigneeMemory,
      wikiSync: completionCtx?.store?.getProject(workItem.projectId)?.wikiSyncRequired === true
        ? (() => {
            const project = completionCtx.store?.getProject(workItem.projectId);
            const legacyPhaseKey = workItem.title.match(/phase[\s-]*(\d+)/i)?.[1];
            const phaseKey = workItem.phaseKey ?? (legacyPhaseKey ? `phase-${legacyPhaseKey}` : undefined);
            const requiredPage = (phaseKey && project?.wikiSyncPhasePages?.[phaseKey]) || project?.wikiSyncPageSlug;
            return (completionCtx.wikiStore?.listPagesByProject(workItem.projectId) ?? []).some((page) => page.status === "published" && page.updatedAt >= workItem.updatedAt && (!requiredPage || page.slug === requiredPage));
          })()
        : undefined,
    },
    {
      journalStore,
      requiredChecks,
      ...(rederiveFromCheckout ? { rederiveFromCheckout: true } : {}),
      // What the checkout already held when this job was released (F-254).
      ...(preExistingPaths ? { preExistingPaths } : {}),
      // One reading for the exemption, the check requirement and the evidence gate: a leaf that may not write is
      // judged on what it observed.
      // An observation is a leaf that may not write, or one that asks for a check to come out **red** — and the
      // second half is measured: run `s19r17`'s baseline leaf asks for `exits non-zero` and two `FAILED` lines, and
      // the check-record arm had no way to tell it from a leaf that owes a green runner.
      evidenceOnly:
        inferReadOnlyJob(
          [workItem.title, workItem.description ?? "", ...(workItem.acceptanceCriteria ?? [])].join("\n"),
          [],
          // The project's *other* checkouts: the same reading the dispatch uses, so the isolation claim a leaf makes
          // about its sibling never turns it into an observation (suite 20 run `s20r6`).
          foreignCheckoutPaths(
            completionCtx?.store?.getProject(workItem.projectId),
            completionCtx?.store?.getProject(workItem.projectId)?.repositories
              ?.find((repository) => repository.url === workItem.repository)?.url ??
              completionCtx?.store?.getProject(workItem.projectId)?.repositories?.[0]?.url,
          ),
        ) ||
        expectsFailingCheck({
          title: workItem.title,
          description: workItem.description ?? undefined,
          acceptanceCriteria: workItem.acceptanceCriteria as unknown as string[],
        }),
      // An item with children is judged by them: their checks were gated on each child.
      container: pmStore.listWorkItemsByProject(workItem.projectId).some((item) => item.parentId === workItem.id),
      // The checkout, so Core can answer a criterion about a path it is already holding (BOARD F-145).
      ...(checkoutPath ? { checkoutPath } : {}),
      allowedPaths: declaredScopePaths(workItem, checkoutPath),
      baselineChangedPaths,
      // And a red that was already red when this job started is not this job's doing.
      ...(baseline ? { baseline } : {}),
    },
  );

  if (honesty.block) {
    const { block: _block, ...refusal } = honesty;
    return { outcome: "refused", block: refusal };
  }

  if (!checkEval.ok) {
    // Unreachable while `shouldBlockDishonestSuccess` owns the same rule, and kept so a decision can never
    // pass a check the product required: the two must agree or one of them is wrong.
    const [, names = ""] = checkEval.message.split(": ");
    return {
      outcome: "refused",
      block: {
        code: /failed/i.test(checkEval.message) ? "checks_failed" : "checks_not_run",
        field: "checks",
        reason: checkEval.message,
        missing: names.replace(/\.$/, "").split(", ").filter(Boolean),
      },
    };
  }

  return { outcome: "closed" };
}

/**
 * The closure decision for a work item's most recently completed job, or `no_settled_job`.
 *
 * Read-only: nothing is written, no gate is raised, no status changes. It is what a surface calls when it
 * has to name the blocking rule for an item whose refusal predates the durable record.
 */
export function decideWorkItemClosure(
  ctx: ReconciliationContext,
  workItemId: string,
): { outcome: "closed" } | { outcome: "refused"; block: ClosureBlock } | { outcome: "no_settled_job" } {
  const workItem = ctx.pmStore.getWorkItem(workItemId);
  if (!workItem) return { outcome: "no_settled_job" };

  const jobId = latestCompletedJobId(ctx.journalStore, workItem.id) ?? workItem.jobId;
  const job = jobId ? ctx.store.getJob(jobId) : undefined;
  const result = jobId ? ctx.store.getJobResult(jobId) : undefined;
  if (!jobId || !job || job.status !== "succeeded" || !result) return { outcome: "no_settled_job" };

  return decideClosureAgainstJob(
    ctx.pmStore,
    ctx.journalStore,
    workItem,
    result,
    ctx.memoryStore,
    ctx.completionCtx,
    linkedFileCheckout(ctx.store.getProject(workItem.projectId)?.repositories?.[0]?.url),
    baselineBefore({ store: ctx.store, journalStore: ctx.journalStore }, workItem.projectId, jobId),
    ctx.store,
  );
}

/**
 * The closure decision for a succeeded job: everything the product can check about *whether this item is
 * done*, in one place, because three callers need it — the job-completion path, an answered human gate,
 * and a read surface that must name the rule without deciding anything.
 *
 * Closes the item (and runs the hooks closure owes: the phase auditor, the parent rollup) or reports why it
 * cannot, including the human decisions that are still open or were refused — and records that refusal as a
 * `closure_refused` journal entry, so the block is legible after this call is over (BOARD F-088).
 */
function attemptWorkItemClosure(
  pmStore: PmStore,
  journalStore: JournalStore | undefined,
  workItem: WorkItemRecord,
  jobId: string,
  result: JobResultRecord,
  memoryStore: MemoryStore | undefined,
  completionCtx?: CompletionRecipientContext,
  rederiveFromCheckout = false,
): { closed: boolean; reason?: string; refusal?: ClosureRefusal } {
  const decision = decideClosureAgainstJob(
    pmStore,
    journalStore,
    workItem,
    result,
    memoryStore,
    completionCtx,
    linkedFileCheckout(completionCtx?.store?.getProject(workItem.projectId)?.repositories?.[0]?.url),
    completionCtx?.store
      ? baselineBefore({ store: completionCtx.store, journalStore }, workItem.projectId, jobId)
      : undefined,
    completionCtx?.store,
    rederiveFromCheckout,
  );

  if (decision.outcome === "refused") {
    // A refusal the operator cannot act on is a deadlock: the item is `blocked`, `blocked` is retryable,
    // and the retry is refused in the same words. When a decision no tool can make is part of it, the item
    // is turned into that decision — a recorded review plus a required question the web UI and the CLI
    // already render — and the answer closes it without another job. Measured 2026-09-30 on suite 08's
    // fourth run: the closure gate refused the leaf for one un-decidable criterion, no gate was raised, and
    // the leaf could never close (BOARD F-082). See `manual-evidence-gate`.
    openManualEvidenceGates({
      workItem,
      journalStore,
      questionStore: completionCtx?.questionStore,
      askedByAgentId: workItem.assigneeAgentId ?? workItem.assignedByAgentId ?? "",
      reason: decision.block.reason,
      // The refusal's own list is what makes "missing" and "not asked" impossible at once (BOARD F-187).
      refusedCriterionIds: decision.block.criterionIds,
      // And the gate's recommended answer follows what the job actually landed (BOARD F-193) — and, since F-205, why:
      // a leaf that was forbidden to write is not incomplete for having written nothing.
      jobLandedFiles: Array.isArray(result.output?.filesChanged)
        ? (result.output.filesChanged as unknown[]).filter((entry): entry is string => typeof entry === "string")
        : undefined,
      jobWasReadOnly: inferReadOnlyJob(
        `${workItem.title}\n${workItem.description ?? ""}`,
        workItem.acceptanceCriteria ?? [],
      ),
      // A run the platform ended is not a report, it is a record of not finishing (BOARD F-214): the gate must not
      // recommend accepting a criterion on the strength of it.
      jobReportPresent:
        jobConcluded(result) &&
        Boolean(
          completionRecordFromJournal(journalStore, workItem.id)?.reportText?.trim() ||
            (typeof result.output?.summary === "string" && result.output.summary.trim()),
        ),
    });
    pmStore.updateWorkItem(workItem.id, { status: "blocked" });
    // A child that just became `blocked` is the container's business too: without this the container's
    // column keeps whatever it was (measured on run `s08r10`: `b7421984` was refused at `19:09:34Z` and its
    // container `c04462e4` kept reading its own stale column, BOARD F-089).
    rollupDerivedStatusForItemAndAncestors(pmStore, workItem.id);
    const detail = manualEvidenceBlockDetail(journalStore, workItem.id);
    const refusal = buildClosureRefusal(workItem, decision.block);
    recordClosureRefusal(journalStore, refusal);
    return {
      closed: false,
      reason: `${decision.block.reason}${detail ?? ""}`,
      refusal,
    };
  }

  pmStore.updateWorkItem(workItem.id, { status: "done" });
  ensurePhaseAuditorAfterLeafDone(
    pmStore,
    completionCtx?.agentStore,
    completionCtx?.store,
    workItem.id,
    journalStore,
  );
  // Its own status too, when it has children: a container's status is its children's, and a decision about
  // the container's own settled job is not a decision about the tree under it (BOARD F-089).
  rollupDerivedStatusForItemAndAncestors(pmStore, workItem.id);

  if (completionCtx?.store) {
    runPhaseCompletionHooks(
      pmStore,
      completionCtx.store,
      journalStore,
      completionCtx.wikiStore,
      completionCtx.agentStore,
      workItem.id,
      completionCtx.postActionStore,
      memoryStore,
    );
  }
  return { closed: true };
}

export function syncWorkItemFromJobResult(
  pmStore: PmStore,
  jobId: string,
  jobStatus: string,
  journalStore?: JournalStore,
  result?: JobResultRecord,
  memoryStore?: MemoryStore,
  completionCtx?: CompletionRecipientContext,
): void {
  const workItem = pmStore.getWorkItemByJobId(jobId);
  if (!workItem) return;

  if (jobStatus === "succeeded") {
    if (journalStore && result) {
      recordCompletionReportJournal(journalStore, pmStore, workItem, jobId, result, completionCtx);
    }
    if (memoryStore && result) {
      recordCompletionAgentMemory(memoryStore, workItem, result);
    }
    recordWorkPostAction(
      {
        pmStore,
        agentStore: completionCtx?.agentStore,
        journalStore,
        memoryStore,
        store: completionCtx?.store,
        wikiStore: completionCtx?.wikiStore,
        reviewStore: completionCtx?.postActionStore,
      },
      workItem,
      jobId,
      result,
      "work_completed",
      workItem.assigneeAgentId,
    );

    if (!result) return;

    // The decision lives in `attemptWorkItemClosure`, which the answered-gate path also calls: whether a
    // work item is done is one question with one implementation, and it must not drift between the path
    // that finishes a job and the path that records the emperor's decision.
    attemptWorkItemClosure(
      pmStore,
      journalStore,
      workItem,
      jobId,
      result,
      memoryStore,
      completionCtx,
    );
    return;
  }

  if (jobStatus === "failed" || jobStatus === "expired" || jobStatus === "cancelled") {
    // A settled item is settled, and a later dispatch does not unsettle it: a leaf the operator cancelled stays
    // cancelled, and one already done stays done, whatever a re-dispatch of it did. This guard is the cheap half;
    // the arm below is the one BOARD F-093 is about.
    if (workItem.status === "done" || workItem.status === "cancelled") return;

    recordWorkPostAction(
      {
        pmStore,
        agentStore: completionCtx?.agentStore,
        journalStore,
        memoryStore,
        store: completionCtx?.store,
        wikiStore: completionCtx?.wikiStore,
        reviewStore: completionCtx?.postActionStore,
      },
      workItem,
      jobId,
      result,
      "work_failed",
      workItem.assigneeAgentId,
    );
    // **A failure does not displace a success.** Measured 2026-10-04 on suite 08's `s08r11` and again on suite
    // 19's `s19r17` (BOARD F-093): a leaf dispatched twice in one turn had its first job succeed and write the
    // deliverable, then its second land nothing and fail — and this line wrote `blocked` over an item whose work
    // was on disk, freezing every item under it. The verdict is the deliverable, not the last dispatch: when the
    // item's own latest **succeeded** job still closes it, the failure is recorded (it is, above) and the item is
    // decided against the job that did the work.
    const settled = settledSuccessFor(workItem.id, jobId, journalStore, completionCtx?.store);
    if (
      settled &&
      attemptWorkItemClosure(
        pmStore,
        journalStore,
        workItem,
        settled.jobId,
        settled.result,
        memoryStore,
        completionCtx,
      ).closed
    ) {
      return;
    }

    pmStore.updateWorkItem(workItem.id, { status: "blocked" });
    rollupDerivedStatusForItemAndAncestors(pmStore, workItem.id);
  }
}

/**
 * The item's latest completed job that **succeeded**, with its result — excluding the job that just reported.
 *
 * Read from the journal, for the reason `latestCompletedJobId` gives: the completion report is the durable record
 * that names which job did the work, and only a succeeded job writes one.
 */
function settledSuccessFor(
  workItemId: string,
  currentJobId: string,
  journalStore?: JournalStore,
  store?: Store,
): { jobId: string; result: JobResultRecord } | undefined {
  if (!journalStore || !store) return undefined;
  const entries = journalStore
    .listForWorkItem(workItemId, { kinds: ["completion_report"], limit: 50 })
    .filter((entry) => entry.workItemId === workItemId && entry.refType === "job" && Boolean(entry.refId))
    .slice()
    .sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
  for (const entry of entries.reverse()) {
    const settledJobId = entry.refId as string;
    if (settledJobId === currentJobId) continue;
    const job = store.getJob(settledJobId);
    const result = store.getJobResult(settledJobId);
    if (job?.status === "succeeded" && result) return { jobId: settledJobId, result };
  }
  return undefined;
}
