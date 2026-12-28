/**
 * Ownership of existing storage tables. Scoped tables require a row-level ownership
 * decision before export. Unresolved rows must stay in the installation.
 */
export const persistenceOwnership = {
  projects: { scope: "project", via: "id" },
  goals: { scope: "project", via: "project_id" },
  tasks: { scope: "project", via: "goal_id -> goals.project_id" },
  jobs: { scope: "project", via: "task_id -> tasks.goal_id" },
  job_results: { scope: "project", via: "job_id -> jobs.task_id" },
  workers: { scope: "platform" },
  events: { scope: "scoped", via: "Explicit project correlation required" },
  bootstrap_state: { scope: "platform" },
  project_portable_locations: { scope: "platform" },
  agents: { scope: "scoped", via: "Project seat references and parent chain" },
  shipments: { scope: "project", via: "project_id" },
  project_documents: { scope: "project", via: "project_id" },
  wiki_page_comments: { scope: "project", via: "project_id" },
  roadmap_milestones: { scope: "project", via: "project_id" },
  work_items: { scope: "project", via: "project_id" },
  delegation_events: { scope: "project", via: "work_item_id -> work_items.project_id" },
  conversations: { scope: "scoped", via: "project_id when present" },
  chat_messages: { scope: "scoped", via: "conversation_id -> conversations.project_id" },
  skills: { scope: "scoped", via: "project_id when present" },
  agent_skills: { scope: "scoped", via: "Agent seat and skill ownership" },
  agent_questions: { scope: "scoped", via: "project_id when present" },
  agent_blockages: { scope: "scoped", via: "project_id when present" },
  work_item_journal_entries: { scope: "project", via: "project_id" },
  post_action_reviews: { scope: "project", via: "project_id" },
  agent_memories: { scope: "scoped", via: "project_id when present; private to the seat" },
  scope_refusals: { scope: "scoped", via: "project_id when present" },
  scope_requests: { scope: "scoped", via: "project_slug resolved to project identity" },
} as const;

export const PROJECT_MANIFEST_PATH = ".kampaku/manifest.json";
export const PROJECT_FORMAT = "kampaku-project";
export const PROJECT_SCHEMA_VERSION = 3;

export interface ProjectManifest {
  format: typeof PROJECT_FORMAT;
  schemaVersion: typeof PROJECT_SCHEMA_VERSION;
  projectId: string;
  snapshotId: string;
  createdAt: string;
}

export function isPortableUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value);
}

export type ManifestValidation =
  | { ok: true; manifest: ProjectManifest }
  | { ok: false; reason: "invalid_manifest" | "unsupported_version" };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Validate only the manifest. Import must separately validate records and references. */
export function validateProjectManifest(value: unknown): ManifestValidation {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, reason: "invalid_manifest" };
  }
  const record = value as Record<string, unknown>;
  if (record.format !== PROJECT_FORMAT || !Number.isSafeInteger(record.schemaVersion)) {
    return { ok: false, reason: "invalid_manifest" };
  }
  if (record.schemaVersion !== PROJECT_SCHEMA_VERSION) {
    return { ok: false, reason: "unsupported_version" };
  }
  const keys = ["format", "schemaVersion", "projectId", "snapshotId", "createdAt"];
  if (
    Object.keys(record).length !== keys.length || !keys.every((key) => Object.hasOwn(record, key)) ||
    !isPortableUuid(record.projectId) || !isPortableUuid(record.snapshotId) ||
    typeof record.createdAt !== "string"
  ) {
    return { ok: false, reason: "invalid_manifest" };
  }
  const time = new Date(record.createdAt);
  if (!Number.isFinite(time.getTime()) || time.toISOString() !== record.createdAt) {
    return { ok: false, reason: "invalid_manifest" };
  }
  return { ok: true, manifest: record as unknown as ProjectManifest };
}
