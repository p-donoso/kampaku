export interface AgentRecord {
  id: string;
  slug: string;
  name: string;
  parentId: string | null;
  source: "builtin" | "bootstrap" | "generated";
  responsibilities: string;
  systemPrompt: string;
  status: "active" | "archived";
  skills?: string[];
  createdAt: string;
}

export interface GlobalSystemPromptSettings {
  prompt: string;
}

export interface ModelProviderSettings {
  provider: string;
  protocol: "openai-v1";
  baseUrl: string;
  model: string;
  apiKeyConfigured: boolean;
}

export interface AgentTreeNode {
  agent: AgentRecord;
  children: AgentTreeNode[];
}

export type AgentWorkload = "running" | "queued" | "idle" | "attention";

export type AgentLastActivitySource = "work_item" | "delegation" | "memory" | "conversation";

export interface AgentRosterEntry {
  id: string;
  slug: string;
  name: string;
  responsibilities: string;
  parentId: string | null;
  parentSlug: string | null;
  status: "active" | "archived";
  source: "builtin" | "bootstrap" | "generated";
  skills: string[];
  workload: AgentWorkload;
  activeTasks: number;
  failedTasks: number;
  pendingTasks: number;
  totalTasks: number;
  currentTask?: { title: string; projectSlug: string; phase: string };
  projectSlugs: string[];
  memoryCounts: { logs: number; learnings: number };
  lastActivityAt: string | null;
  lastActivitySource?: AgentLastActivitySource;
}

export interface AgentRosterRollup {
  activeTasks: number;
  failedTasks: number;
  totalTasks: number;
  learnings: number;
  hasActiveChild: boolean;
}

export interface AgentRosterNode {
  agent: AgentRosterEntry;
  children: AgentRosterNode[];
  rollup?: AgentRosterRollup;
}

export interface ProjectContextFact<T = unknown> {
  value: T | null;
  state: "declared" | "discovered" | "verified" | "stale" | "unknown";
  sources: string[];
  observedAt: string | null;
  verifiedAt: string | null;
}
export interface ProjectContextView {
  version: 1;
  projectId: string;
  fields: Record<string, ProjectContextFact>;
  repositories: Array<{
    id: string;
    url: string;
    role: ProjectContextFact<string>;
    branch: ProjectContextFact<string>;
    defaultBranch: ProjectContextFact<string>;
    localPath: ProjectContextFact<string>;
    access: ProjectContextFact<string>;
    revision: ProjectContextFact<string>;
    documentation: ProjectContextFact<string>;
    languages: ProjectContextFact<string[]>;
    toolchains: ProjectContextFact<string[]>;
    checks: ProjectContextFact<Array<{ name: string; command: string; directory: string; evidence: string }>>;
  }>;
  refreshedAt: string;
}

export interface ProjectRecord {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: string;
  projectLeadAgentId?: string | null;
  /**
   * The owner in the spelling every other surface uses.
   *
   * Resolved once, server-side, by `getEnrichedProjectOverview` (BOARD F-109). It is what the wiki panel sends to
   * the approve/reject routes, which authorise the project's **linked lead** — a browser that sent the agent id
   * would be refused, and one that sent its own identity would be refused too.
   */
  projectLeadSlug?: string | null;
  coherenceStrategy?: string | null;
  planGranularity?: "standard" | "fine";
  wikiSyncRequired?: boolean;
  wikiSyncPageSlug?: string;
  wikiSyncPhasePages?: Record<string, string>;
  repositories: Array<{ url: string; role: string; defaultBranch?: string }>;
  projectContext?: ProjectContextView;
  createdAt: string;
  updatedAt: string;
}

export type PlanGranularity = "standard" | "fine";

export interface WorkItemComplexity {
  granularity: PlanGranularity;
  depth: number;
  role: "container" | "leaf";
  leafCount: number;
  targetLeaves: number;
  minLeaves: number;
  filesUsed: number;
  filesMax: number;
  scriptsUsed: number;
  scriptsMax: number;
  descriptionChars: number;
  minDescriptionChars: number;
}

export interface WorkItemRecord {
  id: string;
  projectId: string;
  parentId?: string | null;
  title: string;
  description?: string | null;
  status: string;
  priority: number;
  sortOrder?: number;
  assigneeAgentId?: string | null;
  assigneeSlug?: string;
  goalId?: string | null;
  jobId?: string | null;
  jobStatus?: string | null;
  executionPhase?: "idle" | "queued" | "running" | "done" | "failed";
  executionLabel?: string;
  dependsOn?: string[];
  acceptanceCriteria?: string[];
  complexity?: WorkItemComplexity;
  routingReason?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WorkItemTreeNode {
  item: WorkItemRecord;
  children: WorkItemTreeNode[];
}

export interface WorkItemChildSummary {
  id: string;
  title: string;
  status: string;
  sortOrder: number;
}

export interface WorkItemTaskOption {
  id: string;
  title: string;
  parentId: string | null;
}

export interface WorkItemEvidenceRecord {
  jobId: string;
  kind: string;
  subject: string;
  passed: boolean;
  observedAt: string;
  sourceTool?: string;
  /**
   * `recorded` when the job named this criterion; `matched` when Core keyed the record to it the way the closure
   * gate does. The panel renders the difference, because one is the producer's claim and the other is the
   * platform's reading.
   */
  attribution?: "recorded" | "matched";
}

/**
 * The evidence a done item's own jobs left, keyed by the criterion id the plan wrote it under.
 *
 * Suite 16 journey 7 asks the operator to open a done item and read *"the evidence that justifies it, including
 * which check produced it"*, and the oracle requires that *"at least one evidence record names the criterion it
 * covers"*. Both facts are answered by `criterionId` — the axis Core stores (`job.evidence_recorded`) and the axis
 * every clearing surface takes (`--criterion ac-N`) — so the panel renders the criteria with their ids and the
 * records beside them instead of a list of prose strings (BOARD F-133).
 */
export interface WorkItemEvidence {
  criteria: Array<{ id: string; text: string; records: WorkItemEvidenceRecord[] }>;
  unkeyed: WorkItemEvidenceRecord[];
  jobs: Array<{
    id: string;
    status: string;
    checks: Array<{ name: string; passed: boolean }>;
    filesChanged: string[];
    finishedAt: string | null;
  }>;
}

export interface WorkItemDetail {
  item: WorkItemRecord & {
    routingReason?: string;
    acceptanceCriteria: string[];
    dependsOn: string[];
  };
  project: { id: string; slug: string; name: string; planGranularity?: PlanGranularity };
  parent?: { id: string; title: string };
  children: WorkItemChildSummary[];
  projectTasks: WorkItemTaskOption[];
  evidence: WorkItemEvidence;
}

export interface ShipmentReport {
  order: { recorded: boolean; detail: string; workItems: string[] };
  scope: { recorded: boolean; detail: string; criteria: string[] };
  artifact: {
    commitSha: string;
    treeSha: string;
    files: string[];
    label?: string;
    cloneCommand: string;
    commands: Array<{ command: string; source: string; exitCode: number | null; ok: boolean; output: string }>;
    cleanClone: boolean;
  };
  evidence: {
    passed: boolean;
    detail: string;
    checks: Array<{ command: string; source: string; exitCode: number | null; ok: boolean; output: string }>;
  };
  capabilities: Array<{ name: string; status: "shipped" | "partial" | "missing" | "deferred"; reason: string }>;
  deferred: Array<{ item: string; reason: string }>;
  missing: Array<{ item: string; reason: string }>;
  unsure: string[];
}

export interface ShipmentVerification {
  status: "shippable" | "not_shippable";
  at: string;
  refResolves: boolean;
  commitSha: string;
  workingTree: {
    matches: boolean;
    changes: Array<{ path: string; change: "modified" | "deleted" | "added" | "untracked" | "head" }>;
  };
  checks: Array<{ command: string; source: string; exitCode: number | null; ok: boolean; output: string }>;
  reason: string;
}

export interface ShipmentRecord {
  id: string;
  projectId: string;
  versionRef: string;
  commitSha: string;
  treeSha: string;
  label?: string;
  repositoryUrl: string;
  status: "shippable" | "not_shippable";
  report: ShipmentReport;
  verification?: ShipmentVerification;
  verifiedAt?: string;
  createdBy: string;
  createdAt: string;
}

export interface ProjectOverview {
  project: ProjectRecord;
  /**
   * Per linked repository: what landed there and what has not.
   *
   * The same sentence the CLI and REST print, so an operator asking *"is this change complete, and which
   * repository is stale?"* gets one answer on all three surfaces instead of a repository list beside a work-item
   * count (eval suite 20). Optional because a Core older than the field answers without it.
   */
  repositoryApplication?: {
    complete: boolean;
    summary: string;
    repositories: Array<{
      url: string;
      role: string;
      primary: boolean;
      total: number;
      open: string[];
      complete: boolean;
    }>;
  };
  documents: Array<{ id: string; slug: string; title: string; contentMd: string }>;
  milestones: Array<{ id: string; title: string; description?: string | null; status: string }>;
  workItems: WorkItemTreeNode[];
  /** The project's shipments, newest first; the same records CLI and REST read. */
  shipments?: ShipmentRecord[];
}

export type ProjectHealth = "attention" | "active" | "idle";

export interface ProjectRosterEntry {
  id: string;
  slug: string;
  name: string;
  description: string;
  status: string;
  projectLeadSlug: string | null;
  /**
   * The repository urls the container holds, rendered by the projects table as paths.
   *
   * Suite 02: the path is a **path string** on every surface that shows project metadata, never a count
   * that cannot be verified against disk. The roster used to carry no repository field, so the table —
   * which renders from it — was the one surface that showed nothing (BOARD F-037).
   */
  repositories: Array<{ url: string; role: string; defaultBranch?: string }>;
  health: ProjectHealth;
  activeTasks: number;
  failedTasks: number;
  pendingTasks: number;
  doneTasks: number;
  totalTasks: number;
  progressPct: number;
  pendingQuestions: number;
  pendingBlockers: number;
  currentTask?: { title: string; assigneeSlug: string | null; phase: string };
  autoExecute: boolean;
  executionGated: boolean;
  executionGateReason?: "pending_questions" | "pending_blockers" | "blocked_task";
  executionGateDetail?: string;
  /**
   * The closure refusal behind a `blocked_task` gate: the rule, the field it read, the item, and the command
   * that clears it. Without it the label could only be the item's title, and the layer above said "an error,
   * pending question, or blocker" — three causes, none of them this one (BOARD F-088).
   */
  executionGateBlocked?: {
    code: string;
    field: string;
    rule: string;
    workItemId: string;
    workItemTitle: string;
    clearWith: string;
  };
  lastActivityAt: string | null;
  updatedAt: string;
}

export interface ProjectRosterTaskNode {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  executionPhase?: "idle" | "queued" | "running" | "done" | "failed";
  executionLabel?: string;
  assigneeSlug: string | null;
  children: ProjectRosterTaskNode[];
}

export interface ProjectRosterTreeNode {
  project: ProjectRosterEntry;
  tasks: ProjectRosterTaskNode[];
}

export interface SkillRecord {
  slug: string;
  name: string;
  description: string;
  capabilities: string[];
  tools: string[];
  promptFragment: string;
  default?: boolean;
  assignedAgentSlugs?: string[];
}

export interface ConversationRecord {
  id: string;
  agentSlug: string;
  projectId: string | null;
  title: string | null;
  summary?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ChatMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  createdAt: string;
}

export interface ChatResponse {
  reply: string;
  conversation_id: string;
  toolsUsed?: string[];
  agentUsed?: "llm" | "stub";
  model?: string;
  /**
   * Where the turn's time went, rendered by Core.
   *
   * Deliberately a string and not the structured numbers: the CLI prints the same sentence from the same
   * function, so the two surfaces cannot describe one turn differently. Measured 2026-09-26 taking suite 07
   * (run 3): a turn spent **955 s over five in-turn model calls** and neither surface could say so.
   */
  accounting_line?: string;
}

export interface GoalAudit {
  goal: { id: string; objective: string; status: string; projectId: string };
  workItemId?: string | null;
  tasks: Array<{ id: string; title: string; status: string; input?: Record<string, unknown> }>;
  jobs: Array<{
    id: string;
    taskId: string;
    status: string;
    capabilities?: string[];
    input?: Record<string, unknown>;
    leaseId?: string;
    leaseExpiresAt?: string;
    startedAt?: string;
    logs?: Array<{ occurredAt: string; line: string }>;
  }>;
  results: Array<{
    jobId: string;
    status: string;
    output?: Record<string, unknown>;
    error?: Record<string, unknown>;
    finishedAt?: string;
  }>;
}

export interface AgentDashboardWorkItem {
  id: string;
  title: string;
  status: string;
  projectSlug: string;
  projectName: string;
  assigneeSlug: string;
  routingReason?: string;
}

export interface AgentDashboard {
  agentSlug: string;
  agentName: string;
  includeSubordinates: boolean;
  byStatus: Record<string, AgentDashboardWorkItem[]>;
  total: number;
}

export interface AgentMemory {
  id: string;
  agentId: string;
  kind: "log" | "learning";
  title: string;
  body: string;
  summary: string | null;
  relevance: number;
  projectId: string | null;
  conversationId: string | null;
  workItemId: string | null;
  metadata: Record<string, unknown>;
  accessCount: number;
  firstAccessedAt: string | null;
  lastAccessedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface FilesystemSettings {
  folders: Array<{ id: string; path: string; label?: string; readOnly?: boolean }>;
  /**
   * What the platform refuses, in the words the refusals themselves use.
   *
   * Read beside the grants so the page answers *"which folders are refused?"* as well as *"which are
   * allowed?"* — the question suite 14 asks and a list of grants cannot answer.
   */
  refused?: string[];
}

export interface RuntimeStatus {
  workersOnline: number;
  /** Every worker that has ever registered, still there or not. */
  workersKnown?: number;
  queuedJobs: number;
  runningJobs: number;
  zombieJobs?: number;
}

export interface AgentQuestion {
  id: string;
  projectId?: string;
  workItemId?: string;
  question: string;
  context?: string;
  status: "pending" | "answered";
  askedByAgentId: string;
  recipientAgentId: string;
  askedByAgentSlug: string;
  recipientAgentSlug: string;
  escalationPathSlugs: string[];
  answer?: string;
  createdAt: string;
}

export interface AgentBlockage {
  id: string;
  projectId?: string;
  workItemId?: string;
  description: string;
  context?: string;
  status: "pending" | "resolved";
  reportedByAgentId: string;
  recipientAgentId: string;
  reportedByAgentSlug: string;
  recipientAgentSlug: string;
  escalationPathSlugs: string[];
  resolution?: string;
  resolutionKind?: "resolved" | "self_resolved" | "delegated" | "converted_to_question" | "escalated";
  createdAt: string;
}

export type JournalEntryKind =
  | "delegation"
  | "completion_report"
  | "question_raised"
  | "question_answered"
  | "question_escalated"
  | "blocker_reported"
  | "blocker_resolved"
  | "blocker_delegated"
  | "blocker_escalated"
  | "blocker_converted"
  | "audit_proposal"
  /** A closure rule refused a work item: the rule, the field it read, and the command that clears it. */
  | "closure_refused";

export interface WorkItemJournalEntry {
  id: string;
  kind: JournalEntryKind;
  title: string;
  body: string;
  occurredAt: string;
  workItem: { id: string; title: string };
  anchorWorkItemId: string;
  fromAgent?: { id: string; slug: string; name: string };
  toAgent?: { id: string; slug: string; name: string };
  refType?: string;
  refId?: string;
  metadata: Record<string, unknown>;
}

export type WikiPageStatus = "draft" | "pending_approval" | "published" | "archived";

export interface WikiPageRecord {
  id: string;
  projectId: string;
  parentId?: string;
  phaseKey?: string;
  slug: string;
  title: string;
  contentMd: string;
  status: WikiPageStatus;
  /** `shipped` or `planned` — whether the software the page describes exists (BOARD F-120). */
  maturity?: "shipped" | "planned";
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
}

export interface WikiPageTreeNode {
  page: WikiPageRecord;
  children: WikiPageTreeNode[];
}

export interface WikiLinkRef {
  slug: string;
  label?: string;
  title?: string;
  exists: boolean;
  pageId?: string;
}

export interface WikiCommentTreeNode {
  comment: {
    id: string;
    pageId: string;
    projectId: string;
    parentCommentId?: string;
    authorAgentId?: string;
    authorSlug?: string;
    authorName?: string;
    content: string;
    createdAt: string;
  };
  children: WikiCommentTreeNode[];
}

export interface WikiPageDetail {
  page: WikiPageRecord;
  links: WikiLinkRef[];
  backlinks: Array<{ slug: string; title: string; pageId: string }>;
  comments: WikiCommentTreeNode[];
  /** The same word every other surface uses: published, proposal, draft, archived. */
  publication?: "published" | "proposal" | "draft" | "archived";
  pendingEdit?: {
    title?: string;
    contentMd: string;
    proposedBySlug?: string;
    proposedAt?: string;
  };
}

export interface WikiTreeResponse {
  projectId: string;
  projectSlug: string;
  tree: WikiPageTreeNode[];
  pageCount: number;
  pendingCount: number;
  hasRoadmap: boolean;
}
