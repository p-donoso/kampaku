import type Database from "better-sqlite3";
import { createHash, randomUUID } from "node:crypto";
import { KAMPAKU_AGENT_ID } from "../agents/definitions.js";
import {
  PROJECT_FORMAT, PROJECT_SCHEMA_VERSION, validateProjectManifest, type ProjectManifest,
} from "./project-portability.js";

type Sqlite = Database.Database;
type Cell = string | number | null;
type Row = Record<string, Cell>;
export interface ProjectSnapshot {
  manifest: ProjectManifest;
  tables: Record<string, Row[]>;
}

const DIRECT = [
  "goals", "shipments", "project_documents", "wiki_page_comments", "roadmap_milestones",
  "work_items", "work_item_journal_entries", "post_action_reviews",
] as const;
const OPTIONAL = [
  "conversations", "skills", "agent_questions", "agent_blockages", "agent_memories", "scope_refusals",
] as const;
const TABLES = [
  "projects", ...DIRECT, ...OPTIONAL, "tasks", "jobs", "job_results", "delegation_events",
  "chat_messages", "scope_requests", "agents", "agent_skills", "events",
] as const;

function rows(db: Sqlite, table: string): Row[] {
  return db.prepare('SELECT * FROM "' + table + '"').all() as Row[];
}

function selectTables(db: Sqlite, projectId: string): Record<string, Row[]> {
  const result: Record<string, Row[]> = Object.fromEntries(TABLES.map((table) => [table, []]));
  const project = rows(db, "projects").find((row) => row.id === projectId);
  if (!project) throw new Error("Project not found.");
  result.projects = [project];
  for (const table of [...DIRECT, ...OPTIONAL]) {
    result[table] = rows(db, table).filter((row) => row.project_id === projectId);
  }
  const ids = (table: string) => new Set(result[table].map((row) => row.id));
  const children = (table: string, column: string, parent: string) => {
    const parents = ids(parent);
    result[table] = rows(db, table).filter((row) => parents.has(row[column]));
  };
  children("tasks", "goal_id", "goals");
  children("jobs", "task_id", "tasks");
  children("job_results", "job_id", "jobs");
  children("delegation_events", "work_item_id", "work_items");
  children("chat_messages", "conversation_id", "conversations");
  result.scope_requests = rows(db, "scope_requests").filter((row) => row.project_slug === project.slug);

  // Agent definitions can be shared. Include only agents referenced by this project
  // and their ancestors. Shared skills are copied only when a project seat uses them.
  const wanted = new Set<Cell>();
  for (const table of TABLES) {
    for (const row of result[table]) {
      for (const [column, value] of Object.entries(row)) {
        if ((column === "agent_id" || column.endsWith("_agent_id")) && value) wanted.add(value);
      }
    }
  }
  const agents = rows(db, "agents");
  // A project owns its lead and the seats beneath that lead, even before assignment.
  const projectSeats = new Set<Cell>();
  const otherLeads = new Set(rows(db, "projects").filter((row) => row.id !== projectId)
    .map((row) => row.project_lead_agent_id).filter(Boolean));
  const lead = project.project_lead_agent_id;
  if (lead && lead !== KAMPAKU_AGENT_ID && !otherLeads.has(lead)) projectSeats.add(lead);
  for (const id of projectSeats) {
    wanted.add(id);
    for (const agent of agents) {
      if (agent.parent_id === id && !otherLeads.has(agent.id)) projectSeats.add(agent.id);
    }
  }
  for (const row of [...result.conversations, ...result.post_action_reviews]) {
    const agent = agents.find((candidate) => candidate.slug === row.agent_slug);
    if (agent) wanted.add(agent.id);
  }
  for (const id of wanted) {
    const agent = agents.find((row) => row.id === id);
    if (!agent) continue;
    result.agents.push(agent);
    if (agent.parent_id) wanted.add(agent.parent_id);
  }
  const skills = rows(db, "skills");
  const skillSlugs = new Set(result.skills.map((row) => row.slug));
  const assignments = rows(db, "agent_skills");
  for (const assignment of assignments) {
    if (!projectSeats.has(assignment.agent_id) || skillSlugs.has(assignment.skill_slug)) continue;
    const skill = skills.find((row) => row.slug === assignment.skill_slug && row.project_id == null);
    if (skill) {
      result.skills.push(skill);
      skillSlugs.add(skill.slug);
    }
  }
  result.agent_skills = assignments.filter((row) =>
    wanted.has(row.agent_id) && skillSlugs.has(row.skill_slug));
  const related = new Set<Cell>();
  for (const table of TABLES) {
    if (["agents", "agent_skills", "skills", "events"].includes(table)) continue;
    for (const row of result[table]) if (row.id) related.add(row.id);
  }
  // Platform events can contain credentials or unrelated operational data.
  result.events = rows(db, "events").filter((row) =>
    related.has(row.correlation_id) &&
    /^(?:project|goal|task|job|work_item|shipment|wiki|delegation)\./.test(String(row.event_type)));
  return result;
}

// Reject credential-bearing data rather than silently changing historical evidence.
function assertNoSecrets(value: unknown): void {
  if (typeof value === "string") {
    // "task-" contains "sk-" without being a credential prefix.
    const scanned = value.replace(/\btask-/gi, "task_");
    if (/-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----|(?:gh[pousr]_|github_pat_|sk-[A-Za-z0-9])[A-Za-z0-9_-]{12,}|Bearer\s+[A-Za-z0-9._~-]{16,}|https?:\/\/[^/\s:@]+:[^/\s@]+@/i.test(scanned)) {
      throw new Error("Project data contains a possible credential. Remove it before exporting.");
    }
  } else if (Array.isArray(value)) {
    value.forEach(assertNoSecrets);
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (/^(?:api[_-]?key|password|access[_-]?token|refresh[_-]?token|private[_-]?key|secret[_-]?value)$/i.test(key) && item != null) {
        throw new Error("Project data contains a credential field. Remove it before exporting.");
      }
      assertNoSecrets(item);
      if (typeof item === "string" && /^[\[{]/.test(item.trim())) {
        try { const parsed: unknown = JSON.parse(item); assertNoSecrets(parsed); }
        catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      }
    }
  }
}

function portableLease(value: string): string {
  if (value.startsWith("portable-lease-")) return value;
  return "portable-lease-" + createHash("sha256").update(value).digest("hex");
}

function removeLiveCapabilities(tables: Record<string, Row[]>): void {
  for (const job of tables.jobs) {
    job.lease_id = null;
    job.lease_expires_at = null;
    job.worker_id = null;
  }
  for (const result of tables.job_results) {
    if (typeof result.lease_id === "string") result.lease_id = portableLease(result.lease_id);
  }
  for (const conversation of tables.conversations) conversation.active_turn_json = null;
  function redact(value: unknown): unknown {
    if (Array.isArray(value)) return value.map(redact);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [
      key, /^lease_?id$/i.test(key) && typeof item === "string" ? portableLease(item) : redact(item),
    ]));
  }
  for (const event of tables.events) {
    if (typeof event.payload_json !== "string" || !/lease_?id/i.test(event.payload_json)) continue;
    const payload: unknown = JSON.parse(event.payload_json);
    event.payload_json = JSON.stringify(redact(payload));
  }
}

export function captureProjectSnapshot(db: Sqlite, projectId: string, snapshotId: string = randomUUID()): ProjectSnapshot {
  const tables = selectTables(db, projectId);
  removeLiveCapabilities(tables);
  assertNoSecrets(tables);
  return {
    manifest: {
      format: PROJECT_FORMAT, schemaVersion: PROJECT_SCHEMA_VERSION, projectId, snapshotId,
      createdAt: new Date().toISOString(),
    },
    tables,
  };
}

function stableRows(rows: Row[]): string[] {
  return rows.map((row) => JSON.stringify(Object.entries(row).sort(([a], [b]) => a.localeCompare(b)))).sort();
}

/** Validate in an isolated database before any installation writes. */
export function validateSnapshotRows(db: Sqlite, input: unknown): ProjectSnapshot {
  if (!input || typeof input !== "object") throw new Error("Invalid project snapshot.");
  const snapshot = input as ProjectSnapshot;
  const validation = validateProjectManifest(snapshot.manifest);
  if (!validation.ok) throw new Error("Invalid project manifest: " + validation.reason);
  if (!snapshot.tables || typeof snapshot.tables !== "object" ||
      Object.keys(snapshot.tables).length !== TABLES.length ||
      !TABLES.every((table) => Array.isArray(snapshot.tables[table]))) {
    throw new Error("Invalid project tables.");
  }
  assertNoSecrets(snapshot.tables);
  for (const table of TABLES) {
    const columns = db.prepare('PRAGMA table_info("' + table + '")').all() as
      { name: string; type: string; notnull: number }[];
    for (const row of snapshot.tables[table]) {
      if (!row || typeof row !== "object" || Array.isArray(row) ||
          Object.keys(row).length !== columns.length || columns.some((column) => {
            const value = row[column.name];
            return value === undefined || (value === null ? !!column.notnull :
              column.type.toUpperCase().includes("INT") ? !Number.isSafeInteger(value) : typeof value !== "string");
          })) throw new Error("Invalid row in " + table + ".");
    }
  }
  // The caller checks ownership again after staging the rows in an isolated database.
  return snapshot;
}

export function insertSnapshotRows(db: Sqlite, snapshot: ProjectSnapshot, allowIdenticalShared = false): void {
  for (const table of TABLES) {
    const columns = db.prepare('PRAGMA table_info("' + table + '")').all() as { name: string; pk: number }[];
    const names = columns.map((column) => column.name);
    const primary = columns.filter((column) => column.pk).sort((a, b) => a.pk - b.pk).map((column) => column.name);
    const insert = db.prepare('INSERT INTO "' + table + '" (' + names.map((name) => '"' + name + '"').join(",") +
      ") VALUES (" + names.map(() => "?").join(",") + ")");
    for (const row of snapshot.tables[table]) {
      if (allowIdenticalShared && (table === "agents" || table === "agent_skills" || table === "skills" && row.project_id == null)) {
        const existing = rows(db, table).find((candidate) => primary.every((key) => candidate[key] === row[key]));
        if (existing && stableRows([existing])[0] === stableRows([row])[0]) continue;
      }
      insert.run(...names.map((name) => row[name]));
    }
  }
}

export function assertSnapshotOwnership(db: Sqlite, snapshot: ProjectSnapshot): void {
  const references: Array<[string, string, string]> = [
    ["work_items", "parent_id", "work_items"], ["work_items", "goal_id", "goals"],
    ["work_items", "job_id", "jobs"], ["project_documents", "parent_id", "project_documents"],
    ["wiki_page_comments", "page_id", "project_documents"],
    ["wiki_page_comments", "parent_comment_id", "wiki_page_comments"],
    ["work_item_journal_entries", "work_item_id", "work_items"],
    ["work_item_journal_entries", "anchor_work_item_id", "work_items"],
    ["agent_questions", "work_item_id", "work_items"], ["agent_blockages", "work_item_id", "work_items"],
    ["agent_memories", "work_item_id", "work_items"], ["agent_memories", "conversation_id", "conversations"],
    ["post_action_reviews", "work_item_id", "work_items"],
  ];
  for (const [table, column, target] of references) {
    const ids = new Set(snapshot.tables[target].map((row) => row.id));
    for (const row of snapshot.tables[table]) {
      if (row[column] != null && !ids.has(row[column])) {
        throw new Error("Unresolved project reference: " + table + "." + column + ".");
      }
    }
  }
  const agentIds = new Set<Cell>([KAMPAKU_AGENT_ID, ...snapshot.tables.agents.map((row) => row.id)]);
  for (const table of TABLES) {
    for (const row of snapshot.tables[table]) {
      for (const [column, value] of Object.entries(row)) {
        if ((column === "agent_id" || column.endsWith("_agent_id") || (table === "agents" && column === "parent_id")) &&
            value != null && !agentIds.has(value)) {
          throw new Error("Unresolved agent reference: " + table + "." + column + ".");
        }
      }
    }
  }
  const selected = selectTables(db, snapshot.manifest.projectId);
  for (const table of TABLES) {
    if (JSON.stringify(stableRows(selected[table])) !== JSON.stringify(stableRows(snapshot.tables[table]))) {
      throw new Error("Snapshot contains records outside project ownership: " + table + ".");
    }
  }
}
