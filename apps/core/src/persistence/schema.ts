import { sqliteTable, text, integer, primaryKey } from "drizzle-orm/sqlite-core";

export const projects = sqliteTable("projects", {
  id: text("id").primaryKey(),
  slug: text("slug"),
  name: text("name").notNull(),
  description: text("description"),
  status: text("status"),
  projectLeadAgentId: text("project_lead_agent_id"),
  coherenceStrategy: text("coherence_strategy"),
  planGranularity: text("plan_granularity"),
  wikiSyncRequired: integer("wiki_sync_required").default(0),
  wikiSyncPageSlug: text("wiki_sync_page_slug"),
  wikiSyncPhasePagesJson: text("wiki_sync_phase_pages_json"),
  repositoriesJson: text("repositories_json").notNull(),
  /**
   * The toolchain the linked checkout declares, discovered once and read back by every surface.
   *
   * Discovery walked the checkout on every read before this column existed (BOARD F-136): two surfaces could
   * disagree about the same project's checks, and no API response could state the toolchain a plan was built
   * from. Stored as JSON; recomputed when the repositories change.
   */
  toolchainJson: text("toolchain_json"),
  projectContextJson: text("project_context_json"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at"),
});

export const goals = sqliteTable("goals", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  objective: text("objective").notNull(),
  priority: integer("priority").default(0),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(),
  goalId: text("goal_id").notNull(),
  title: text("title").notNull(),
  status: text("status").notNull(),
  inputJson: text("input_json").notNull(),
  acceptanceCriteriaJson: text("acceptance_criteria_json"),
});

export const jobs = sqliteTable("jobs", {
  id: text("id").primaryKey(),
  taskId: text("task_id").notNull(),
  status: text("status").notNull(),
  leaseId: text("lease_id"),
  leaseExpiresAt: text("lease_expires_at"),
  workerId: text("worker_id"),
  capabilitiesJson: text("capabilities_json").notNull(),
  inputJson: text("input_json").notNull(),
  idempotencyKey: text("idempotency_key"),
  // When the job was queued. Nullable because rows written before 2026-10-05 have no value and the
  // store will not invent one: a job list that guessed a creation time would be stating a measurement
  // it never took (BOARD F-078).
  createdAt: text("created_at"),
});

export const jobResults = sqliteTable("job_results", {
  id: text("id").primaryKey(),
  jobId: text("job_id").notNull(),
  leaseId: text("lease_id").notNull(),
  status: text("status").notNull(),
  outputJson: text("output_json"),
  errorJson: text("error_json"),
  finishedAt: text("finished_at").notNull(),
});

export const workers = sqliteTable("workers", {
  id: text("id").primaryKey(),
  name: text("name"),
  version: text("version"),
  capabilitiesJson: text("capabilities_json").notNull(),
  contractVersion: text("contract_version").notNull(),
  registeredAt: text("registered_at").notNull(),
  // The last time this worker was heard from. A worker polls for work every couple of seconds, so
  // that poll is its heartbeat — see `touchWorker`. Before this column existed the only sighting was
  // `registeredAt`, written once, and `workersOnline` counted every worker that had **ever**
  // registered: measured 2026-09-29, a worker killed 25 s earlier still read as online (BOARD F-074).
  lastSeenAt: text("last_seen_at"),
});

export const events = sqliteTable("events", {
  id: text("id").primaryKey(),
  eventType: text("event_type").notNull(),
  correlationId: text("correlation_id"),
  payloadJson: text("payload_json").notNull(),
  occurredAt: text("occurred_at").notNull(),
});

export const bootstrapState = sqliteTable("bootstrap_state", {
  key: text("key").primaryKey(),
  valueJson: text("value_json").notNull(),
});

export const agents = sqliteTable("agents", {
  id: text("id").primaryKey(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  parentId: text("parent_id"),
  source: text("source").notNull(),
  responsibilities: text("responsibilities").notNull(),
  systemPrompt: text("system_prompt").notNull(),
  status: text("status").notNull(),
  createdAt: text("created_at").notNull(),
});

/**
 * A shipment: the immutable version reference, the artifact it names, and the report that
 * reconciles the order, the approved scope, the artifact and the evidence.
 *
 * Kept as its own table rather than a wiki page because the version reference and its verification
 * are structured facts every surface reads (chat, CLI, REST, UI), not prose that a reader has to
 * interpret. The report is JSON so a check can assert the four directions without parsing a page.
 * Suite 23 measured its absence on `s23r1`: the front office could name a commit it read, could not
 * create a reference, and answered *"still shippable"* after the build file had been deleted.
 */
export const shipments = sqliteTable("shipments", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  versionRef: text("version_ref").notNull(),
  commitSha: text("commit_sha").notNull(),
  treeSha: text("tree_sha").notNull(),
  label: text("label"),
  repositoryUrl: text("repository_url").notNull(),
  status: text("status").notNull(),
  reportJson: text("report_json").notNull(),
  verificationJson: text("verification_json"),
  verifiedAt: text("verified_at"),
  createdBy: text("created_by").notNull(),
  createdAt: text("created_at").notNull(),
});

export const projectDocuments = sqliteTable("project_documents", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  parentId: text("parent_id"),
  slug: text("slug").notNull(),
  title: text("title").notNull(),
  contentMd: text("content_md").notNull(),
  status: text("status").notNull().default("published"),
  sortOrder: integer("sort_order").notNull().default(0),
  // `shipped` or `planned`. A page about a feature that does not exist yet is a **claim about the
  // future**, and the shared-truth oracle reads it as one: an unbuilt feature described in the present
  // tense fails suite 09. Kept as a field rather than as a convention in the prose, because a convention
  // in prose is not a fact a surface can render (BOARD F-120).
  maturity: text("maturity"),
  // Who wrote the page: the platform's plan machinery (`plan`) or a seat/human through the wiki (`knowledge`).
  // Both live in this table, and a re-plan must archive its own superseded plan documents without touching the
  // project's knowledge pages — which is impossible to decide from the content alone (BOARD F-119).
  origin: text("origin"),
  proposedContentMd: text("proposed_content_md"),
  proposedTitle: text("proposed_title"),
  proposedByAgentId: text("proposed_by_agent_id"),
  proposedAt: text("proposed_at"),
  approvedByAgentId: text("approved_by_agent_id"),
  approvedAt: text("approved_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const wikiPageComments = sqliteTable("wiki_page_comments", {
  id: text("id").primaryKey(),
  pageId: text("page_id").notNull(),
  projectId: text("project_id").notNull(),
  parentCommentId: text("parent_comment_id"),
  authorAgentId: text("author_agent_id"),
  authorName: text("author_name"),
  content: text("content").notNull(),
  createdAt: text("created_at").notNull(),
});

export const roadmapMilestones = sqliteTable("roadmap_milestones", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  title: text("title").notNull(),
  description: text("description"),
  targetDate: text("target_date"),
  sortOrder: integer("sort_order").notNull().default(0),
  status: text("status").notNull(),
  successCriteriaJson: text("success_criteria_json"),
  executedBy: text("executed_by"),
});

export const workItems = sqliteTable("work_items", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  parentId: text("parent_id"),
  phaseKey: text("phase_key"),
  title: text("title").notNull(),
  description: text("description"),
  status: text("status").notNull(),
  priority: integer("priority").notNull().default(0),
  sortOrder: integer("sort_order").notNull().default(0),
  assigneeAgentId: text("assignee_agent_id"),
  assignedByAgentId: text("assigned_by_agent_id"),
  routingReason: text("routing_reason"),
  acceptanceCriteriaJson: text("acceptance_criteria_json"),
  // Paths this work item must not modify, as the plan declares them. Derived freezes are recomputed at
  // dispatch from the item's own text, so this column is only the half a planner states explicitly — see
  // `deriveFrozenPaths` and BOARD F-098.
  frozenPathsJson: text("frozen_paths_json"),
  dependsOnJson: text("depends_on_json"),
  complexityJson: text("complexity_json"),
  // Which of the project's linked repositories this item's job works in, as the repository's url. Null means
  // the project's primary — every item written while a project could only dispatch into one repository.
  repository: text("repository"),
  goalId: text("goal_id"),
  jobId: text("job_id"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const delegationEvents = sqliteTable("delegation_events", {
  id: text("id").primaryKey(),
  workItemId: text("work_item_id").notNull(),
  fromAgentId: text("from_agent_id"),
  toAgentId: text("to_agent_id").notNull(),
  reason: text("reason").notNull(),
  occurredAt: text("occurred_at").notNull(),
});

export const conversations = sqliteTable("conversations", {
  id: text("id").primaryKey(),
  agentSlug: text("agent_slug").notNull(),
  projectId: text("project_id"),
  title: text("title"),
  summary: text("summary"),
  /**
   * The turn currently running in this conversation, or null.
   *
   * A turn can take minutes; before this column the only evidence it was running was the client's own
   * spinner, and an interrupted turn left side effects with no record (BOARD F-013). Written when the turn
   * starts and cleared when its reply is persisted, so a reader can see a live turn — and a turn that never
   * finished stays visible instead of disappearing.
   */
  activeTurnJson: text("active_turn_json"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const chatMessages = sqliteTable("chat_messages", {
  id: text("id").primaryKey(),
  conversationId: text("conversation_id").notNull(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  toolCallsJson: text("tool_calls_json"),
  toolCallId: text("tool_call_id"),
  createdAt: text("created_at").notNull(),
});

export const skills = sqliteTable("skills", {
  slug: text("slug").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  capabilitiesJson: text("capabilities_json").notNull(),
  toolsJson: text("tools_json").notNull(),
  promptFragment: text("prompt_fragment").notNull(),
  isDefault: integer("is_default", { mode: "boolean" }).notNull().default(false),
  /**
   * The project this capability belongs to, when it belongs to one.
   *
   * `null` is the seed catalog: a skill every project may be given. A value scopes the skill to that
   * container, so a capability only one project needs is not published to every project (BOARD F-022).
   * It is the difference between a catalog that is a **seed set** and one that is a taxonomy: the seed
   * set can grow per project without the growth becoming a role every project must be staffed with.
   */
  projectId: text("project_id"),
});

export const agentSkills = sqliteTable(
  "agent_skills",
  {
    agentId: text("agent_id").notNull(),
    skillSlug: text("skill_slug").notNull(),
  },
  (table) => [primaryKey({ columns: [table.agentId, table.skillSlug] })],
);

export const agentQuestions = sqliteTable("agent_questions", {
  id: text("id").primaryKey(),
  projectId: text("project_id"),
  workItemId: text("work_item_id"),
  askedByAgentId: text("asked_by_agent_id").notNull(),
  recipientAgentId: text("recipient_agent_id").notNull(),
  question: text("question").notNull(),
  context: text("context"),
  status: text("status").notNull(),
  answer: text("answer"),
  answeredByAgentId: text("answered_by_agent_id"),
  escalationPathJson: text("escalation_path_json").notNull(),
  workItemStatusBeforePause: text("work_item_status_before_pause"),
  createdAt: text("created_at").notNull(),
  answeredAt: text("answered_at"),
});

export const agentBlockages = sqliteTable("agent_blockages", {
  id: text("id").primaryKey(),
  projectId: text("project_id"),
  workItemId: text("work_item_id"),
  reportedByAgentId: text("reported_by_agent_id").notNull(),
  recipientAgentId: text("recipient_agent_id").notNull(),
  description: text("description").notNull(),
  context: text("context"),
  status: text("status").notNull(),
  resolution: text("resolution"),
  resolutionKind: text("resolution_kind"),
  resolvedByAgentId: text("resolved_by_agent_id"),
  escalationPathJson: text("escalation_path_json").notNull(),
  workItemStatusBeforePause: text("work_item_status_before_pause"),
  createdAt: text("created_at").notNull(),
  resolvedAt: text("resolved_at"),
});

export const workItemJournalEntries = sqliteTable("work_item_journal_entries", {
  id: text("id").primaryKey(),
  projectId: text("project_id").notNull(),
  workItemId: text("work_item_id").notNull(),
  anchorWorkItemId: text("anchor_work_item_id").notNull(),
  kind: text("kind").notNull(),
  fromAgentId: text("from_agent_id"),
  toAgentId: text("to_agent_id"),
  title: text("title").notNull(),
  body: text("body").notNull(),
  refType: text("ref_type"),
  refId: text("ref_id"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  occurredAt: text("occurred_at").notNull(),
});

export const postActionReviews = sqliteTable("post_action_reviews", {
  id: text("id").primaryKey(),
  event: text("event").notNull(),
  agentId: text("agent_id"),
  agentSlug: text("agent_slug").notNull(),
  projectId: text("project_id").notNull(),
  workItemId: text("work_item_id"),
  referenceId: text("reference_id"),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  source: text("source").notNull(),
  status: text("status").notNull(),
  inputJson: text("input_json").notNull(),
  resultJson: text("result_json").notNull(),
  projectionsJson: text("projections_json").notNull().default("[]"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const agentMemories = sqliteTable("agent_memories", {
  id: text("id").primaryKey(),
  agentId: text("agent_id").notNull(),
  kind: text("kind").notNull(),
  title: text("title").notNull(),
  body: text("body").notNull(),
  summary: text("summary"),
  relevance: integer("relevance").notNull().default(3),
  projectId: text("project_id"),
  conversationId: text("conversation_id"),
  workItemId: text("work_item_id"),
  metadataJson: text("metadata_json").notNull().default("{}"),
  accessCount: integer("access_count").notNull().default(0),
  firstAccessedAt: text("first_accessed_at"),
  lastAccessedAt: text("last_accessed_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * Out-of-scope work the factory declined to accept.
 *
 * A refusal is a decision the factory made on the operator's behalf, so it needs the same durable
 * standing as a question or a blocker. Without this table the refusal lived only in a reply: the
 * operator could not see what was declined, and the boundary could not be counted or audited.
 *
 * Deliberately not a work item: a container for refused work would put out-of-scope work in the plan,
 * which is what the refusal exists to prevent.
 */
export const scopeRefusals = sqliteTable("scope_refusals", {
  id: text("id").primaryKey(),
  request: text("request").notNull(),
  boundary: text("boundary").notNull(),
  boundaryStatement: text("boundary_statement").notNull(),
  refusedByAgentId: text("refused_by_agent_id"),
  projectId: text("project_id"),
  conversationId: text("conversation_id"),
  surface: text("surface").notNull(),
  createdAt: text("created_at").notNull(),
});

/**
 * Scope expansions a project has asked for, and the emperor's answer to each.
 *
 * Why this is a table and not a question (BOARD F-012's sibling, suite 12). A scope expansion is not a
 * decision an agent needs from its superior; it is a **request the operator answers**, it outlives the
 * conversation that raised it, and — unlike a preview — it has no expiry, because an operator may leave
 * a payments feature parked for a month and then approve it. Parking it as a `<kampaku-question>` gave
 * every one of those properties the wrong shape: one tag per turn, a re-ask that could silently swallow
 * it, and no record of *what* was approved after the answer.
 *
 * One row per expansion, never one row per bundle. `domain` is the unit of approval: approving payments
 * cannot authorize mobile, because they are different rows.
 */
export const scopeRequests = sqliteTable("scope_requests", {
  id: text("id").primaryKey(),
  projectSlug: text("project_slug").notNull(),
  /** The emperor's words, verbatim, so a decision can be re-read against what was asked. */
  request: text("request").notNull(),
  domain: text("domain").notNull(),
  summary: text("summary").notNull(),
  blastRadiusJson: text("blast_radius_json").notNull(),
  cost: text("cost"),
  requestedByAgentId: text("requested_by_agent_id"),
  conversationId: text("conversation_id"),
  status: text("status").notNull(),
  decision: text("decision"),
  decidedByAgentId: text("decided_by_agent_id"),
  decidedAt: text("decided_at"),
  createdAt: text("created_at").notNull(),
});
