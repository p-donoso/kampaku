import type Database from "better-sqlite3";
import { randomUUID, createHash } from "node:crypto";
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync,
  renameSync, statSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  captureProjectSnapshot, validateSnapshotRows, insertSnapshotRows, assertSnapshotOwnership,
  type ProjectSnapshot,
} from "./project-snapshot.js";
import { isPortableUuid, validateProjectManifest, type ProjectManifest } from "./project-portability.js";
import { MIGRATION_SQL, runIncrementalMigrations } from "./migrations.js";
import SqliteDatabase from "better-sqlite3";
import { assertPathWritable, type FilesystemSettings } from "../application/settings/filesystem.js";

type Sqlite = Database.Database;
interface Location {
  project_id: string;
  folder: string;
  repository_index: number;
  last_snapshot: string | null;
  last_hash: string | null;
  pending_snapshot: string | null;
  dirty: number;
  last_error: string | null;
}

const syncing = new WeakSet<Sqlite>();
const MAX_SNAPSHOT_BYTES = 64 * 1024 * 1024;
const TABLES = [
  "projects", "goals", "tasks", "jobs", "job_results", "events", "agents", "shipments",
  "project_documents", "wiki_page_comments", "roadmap_milestones", "work_items",
  "delegation_events", "conversations", "chat_messages", "skills", "agent_skills",
  "agent_questions", "agent_blockages", "work_item_journal_entries", "post_action_reviews",
  "agent_memories", "scope_refusals", "scope_requests",
];

function location(db: Sqlite, id: string): Location | undefined {
  return db.prepare("SELECT * FROM project_portable_locations WHERE project_id = ?").get(id) as Location | undefined;
}

function assertFolderGrant(db: Sqlite, folder: string): void {
  const row = db.prepare("SELECT value_json FROM bootstrap_state WHERE key = 'filesystem_settings'").get() as
    { value_json: string } | undefined;
  const settings = row ? JSON.parse(row.value_json) as FilesystemSettings : { folders: [] };
  assertPathWritable(folder, settings);
}

function safeDirectory(folder: string, create: boolean): string {
  const root = realpathSync(folder);
  if (!statSync(root).isDirectory()) throw new Error("Project folder is not a directory.");
  const directory = join(root, ".kampaku");
  if (create && !existsSync(directory)) mkdirSync(directory, { mode: 0o700 });
  if (!existsSync(directory) || lstatSync(directory).isSymbolicLink() || !lstatSync(directory).isDirectory()) {
    throw new Error("Project state directory is missing or is a symbolic link.");
  }
  return directory;
}

function readStateFile(path: string): string {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_SNAPSHOT_BYTES) {
    throw new Error("Invalid or oversized project state file.");
  }
  return readFileSync(path, "utf8");
}

function readJson(path: string): unknown {
  return JSON.parse(readStateFile(path)) as unknown;
}

function readManifest(directory: string): ProjectManifest {
  const result = validateProjectManifest(readJson(join(directory, "manifest.json")));
  if (!result.ok) throw new Error("Invalid project manifest: " + result.reason);
  return result.manifest;
}

function atomicWrite(path: string, content: string): void {
  const temporary = path + "." + randomUUID() + ".tmp";
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try {
      writeFileSync(fd, content, "utf8");
      fsyncSync(fd);
    } finally { closeSync(fd); }
    renameSync(temporary, path);
    const directory = openSync(dirname(path), "r");
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function hash(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function repositoryIndex(db: Sqlite, projectId: string, folder: string): number {
  const row = db.prepare("SELECT repositories_json FROM projects WHERE id = ?").get(projectId) as
    { repositories_json: string } | undefined;
  if (!row) throw new Error("Project not found.");
  const repositories = JSON.parse(row.repositories_json) as Array<{ url?: string }>;
  return repositories.findIndex((repository) => {
    try {
      return !!repository.url?.startsWith("file://") && realpathSync(fileURLToPath(repository.url)) === folder;
    } catch { return false; }
  });
}

function syncLocation(db: Sqlite, entry: Location): void {
  assertFolderGrant(db, entry.folder);
  const directory = safeDirectory(entry.folder, true);
  const ignore = join(directory, ".gitignore");
  if (!existsSync(ignore)) writeFileSync(ignore, "*\n!.gitignore\n", { flag: "wx", mode: 0o600 });
  const manifestPath = join(directory, "manifest.json");
  if (existsSync(manifestPath)) {
    const current = readManifest(directory);
    if (current.projectId !== entry.project_id ||
        (current.snapshotId !== entry.last_snapshot && current.snapshotId !== entry.pending_snapshot)) {
      throw new Error("Folder state changed outside this installation. Import a separate copy or resolve the conflict.");
    }
    if (current.snapshotId === entry.last_snapshot && entry.last_hash &&
        hash(readStateFile(join(directory, "snapshot-" + current.snapshotId + ".json"))) !== entry.last_hash) {
      throw new Error("Folder snapshot changed outside this installation.");
    }
  } else if (entry.last_snapshot) {
    throw new Error("The bound project manifest is missing.");
  }

  const snapshotId = entry.pending_snapshot ?? randomUUID();
  // Persist the pending identity before publishing files, so a crash can be recovered.
  db.prepare("UPDATE project_portable_locations SET pending_snapshot = ? WHERE project_id = ?")
    .run(snapshotId, entry.project_id);
  const publish = db.transaction(() => {
    const latest = location(db, entry.project_id);
    if (!latest || latest.pending_snapshot !== snapshotId) throw new Error("Concurrent project persistence update.");
    const snapshot = captureProjectSnapshot(db, entry.project_id, snapshotId);
    const content = JSON.stringify({ ...snapshot, repositoryIndex: entry.repository_index });
    if (Buffer.byteLength(content) > MAX_SNAPSHOT_BYTES) throw new Error("Project snapshot exceeds the size limit.");
    atomicWrite(join(directory, "snapshot-" + snapshotId + ".json"), content);
    atomicWrite(manifestPath, JSON.stringify(snapshot.manifest));
    db.prepare("UPDATE project_portable_locations SET last_snapshot = ?, last_hash = ?, pending_snapshot = NULL, dirty = 0, last_error = NULL WHERE project_id = ?")
      .run(snapshotId, hash(content), entry.project_id);
  });
  publish.immediate();
  if (entry.last_snapshot && entry.last_snapshot !== snapshotId) {
    const previous = join(directory, "snapshot-" + entry.last_snapshot + ".json");
    // The manifest already points to the new snapshot. Cleanup is best effort.
    try { if (existsSync(previous) && lstatSync(previous).isFile()) unlinkSync(previous); } catch { /* retry on maintenance */ }
  }
}

export function flushProjectFolders(db: Sqlite): void {
  const entries = db.prepare("SELECT * FROM project_portable_locations WHERE dirty = 1").all() as Location[];
  const errors: string[] = [];
  for (const entry of entries) {
    try { syncLocation(db, entry); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Project persistence failed.";
      db.prepare("UPDATE project_portable_locations SET last_error = ? WHERE project_id = ?").run(message, entry.project_id);
      errors.push(entry.project_id + ": " + message);
    }
  }
  if (errors.length) throw new Error("Project folder synchronization failed. " + errors.join("; "));
}

/** Install after migrations. Dirty flags are committed with the underlying writes. */
export function installProjectFolderSync(db: Sqlite): void {
  db.exec("CREATE TABLE IF NOT EXISTS project_portable_locations (" +
    "project_id TEXT PRIMARY KEY, folder TEXT NOT NULL UNIQUE, repository_index INTEGER NOT NULL," +
    "last_snapshot TEXT, last_hash TEXT, pending_snapshot TEXT, dirty INTEGER NOT NULL DEFAULT 1, last_error TEXT)");
  // Deleting a project leaves its last complete portable copy available for recovery.
  db.exec("CREATE TRIGGER IF NOT EXISTS portable_project_delete AFTER DELETE ON projects " +
    "BEGIN DELETE FROM project_portable_locations WHERE project_id = OLD.id; END");
  const direct = new Set([
    "goals", "shipments", "project_documents", "wiki_page_comments", "roadmap_milestones",
    "work_items", "conversations", "skills", "agent_questions", "agent_blockages",
    "work_item_journal_entries", "post_action_reviews", "agent_memories", "scope_refusals",
  ]);
  const eventOwners = [
    "SELECT id, id AS project_id FROM projects",
    ...["goals", "work_items", "shipments", "project_documents", "wiki_page_comments",
      "roadmap_milestones", "conversations", "agent_questions", "agent_blockages",
      "work_item_journal_entries", "post_action_reviews", "agent_memories", "scope_refusals"]
      .map((table) => 'SELECT id, project_id FROM "' + table + '"'),
    "SELECT tasks.id, goals.project_id FROM tasks JOIN goals ON goals.id = tasks.goal_id",
    "SELECT jobs.id, goals.project_id FROM jobs JOIN tasks ON tasks.id = jobs.task_id JOIN goals ON goals.id = tasks.goal_id",
    "SELECT job_results.id, goals.project_id FROM job_results JOIN jobs ON jobs.id = job_results.job_id JOIN tasks ON tasks.id = jobs.task_id JOIN goals ON goals.id = tasks.goal_id",
    "SELECT delegation_events.id, work_items.project_id FROM delegation_events JOIN work_items ON work_items.id = delegation_events.work_item_id",
    "SELECT chat_messages.id, conversations.project_id FROM chat_messages JOIN conversations ON conversations.id = chat_messages.conversation_id",
  ].join(" UNION ALL ");
  function owner(table: string, row: string): string | null {
    if (table === "projects") return row + ".id";
    if (direct.has(table)) return row + ".project_id";
    if (table === "tasks") return "(SELECT project_id FROM goals WHERE id = " + row + ".goal_id)";
    if (table === "jobs") return "(SELECT goals.project_id FROM tasks JOIN goals ON goals.id = tasks.goal_id WHERE tasks.id = " + row + ".task_id)";
    if (table === "job_results") return "(SELECT goals.project_id FROM jobs JOIN tasks ON tasks.id = jobs.task_id JOIN goals ON goals.id = tasks.goal_id WHERE jobs.id = " + row + ".job_id)";
    if (table === "delegation_events") return "(SELECT project_id FROM work_items WHERE id = " + row + ".work_item_id)";
    if (table === "chat_messages") return "(SELECT project_id FROM conversations WHERE id = " + row + ".conversation_id)";
    if (table === "scope_requests") return "(SELECT id FROM projects WHERE slug = " + row + ".project_slug)";
    if (table === "events") return "(SELECT project_id FROM (" + eventOwners + ") WHERE id = " + row + ".correlation_id LIMIT 1)";
    // Agent definitions and skill assignments can be shared between projects.
    return null;
  }
  for (const table of TABLES) {
    for (const operation of ["INSERT", "UPDATE", "DELETE"]) {
      const rows = operation === "INSERT" ? ["NEW"] : operation === "DELETE" ? ["OLD"] : ["OLD", "NEW"];
      const owners = rows.map((row) => owner(table, row));
      const condition = owners.every((value) => value !== null)
        ? " AND project_id IN (" + owners.join(", ") + ")" : "";
      db.exec('CREATE TRIGGER IF NOT EXISTS "portable_' + table + "_" + operation +
        '" AFTER ' + operation + ' ON "' + table + '" BEGIN UPDATE project_portable_locations SET dirty = 1 WHERE dirty = 0' +
        condition + "; END");
    }
  }
  let flushing = false;
  const flush = () => {
    if (flushing || syncing.has(db) || db.inTransaction) return;
    flushing = true;
    try { flushProjectFolders(db); } finally { flushing = false; }
  };
  const prepare = db.prepare.bind(db);
  Object.defineProperty(db, "prepare", { configurable: true, value: (sql: string) => {
    const statement = prepare(sql);
    if (statement.readonly) return statement;
    const mutation = /^\s*(insert(?:\s+or\s+\w+)?\s+into|update(?:\s+or\s+\w+)?|delete\s+from)\s+["`\[]?(\w+)/i.exec(sql);
    const table = mutation?.[2].toLowerCase();
    const shouldFlush = !!table && (TABLES.includes(table) ||
      (table === "project_portable_locations" && /^insert/i.test(mutation![1])));
    let proxy: typeof statement;
    proxy = new Proxy(statement, {
      get(target, property) {
        if (property === "run" || property === "get" || property === "all" || property === "iterate") {
          return (...args: unknown[]) => {
            const result = Reflect.apply(target[property], target, args);
            if (shouldFlush) flush();
            return result;
          };
        }
        if (property === "raw" || property === "pluck" || property === "expand" || property === "bind") {
          return (...args: unknown[]) => {
            Reflect.apply(target[property], target, args);
            return proxy;
          };
        }
        const value = Reflect.get(target, property, target);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    return proxy;
  } });
  const transaction = db.transaction.bind(db);
  Object.defineProperty(db, "transaction", { configurable: true, value: (callback: (...args: never[]) => unknown) => {
    const native = transaction(callback);
    const wrap = (fn: (...args: never[]) => unknown) => (...args: never[]) => {
      const result = fn(...args);
      flush();
      return result;
    };
    const wrapped = wrap(native);
    for (const mode of ["deferred", "immediate", "exclusive"] as const) {
      Object.defineProperty(wrapped, mode, { value: wrap(native[mode]) });
    }
    return wrapped;
  } });
  // A previous process may have stopped after committing data and before publishing.
  try { flush(); } catch (error) { console.error(error instanceof Error ? error.message : "Project recovery failed."); }
}

export function projectFolderStatus(db: Sqlite, projectId: string) {
  const entry = location(db, projectId);
  return entry ? { folder: entry.folder, dirty: !!entry.dirty, error: entry.last_error, snapshotId: entry.last_snapshot }
    : { folder: null, dirty: false, error: null, snapshotId: null };
}

/** Migrate an existing project into an explicitly selected linked checkout. */
export function bindProjectFolder(db: Sqlite, projectId: string, folder: string): ReturnType<typeof projectFolderStatus> {
  if (!isPortableUuid(projectId)) throw new Error("Portable projects require a UUID identity.");
  const root = realpathSync(folder);
  assertFolderGrant(db, root);
  const index = repositoryIndex(db, projectId, root);
  if (index < 0) throw new Error("Select a linked local repository folder.");
  if (location(db, projectId)) throw new Error("Project already has a bound folder.");
  const directory = safeDirectory(root, true);
  if (existsSync(join(directory, "manifest.json"))) throw new Error("Folder already contains project state. Import it instead.");
  db.prepare("INSERT INTO project_portable_locations (project_id, folder, repository_index, dirty) VALUES (?, ?, ?, 1)")
    .run(projectId, root, index);
  return projectFolderStatus(db, projectId);
}

/** Import never overwrites an existing project. All rows are validated before the transaction. */
export function importProjectFolder(
  db: Sqlite, folder: string, authorizeLocalRepository?: (path: string) => void,
): string {
  const root = realpathSync(folder);
  assertFolderGrant(db, root);
  const directory = safeDirectory(root, false);
  const manifest = readManifest(directory);
  const raw = readJson(join(directory, "snapshot-" + manifest.snapshotId + ".json")) as
    ProjectSnapshot & { repositoryIndex?: unknown };
  const snapshot = validateSnapshotRows(db, raw);
  if (JSON.stringify(snapshot.manifest) !== JSON.stringify(manifest)) throw new Error("Manifest and snapshot disagree.");
  const index = raw.repositoryIndex;
  if (!Number.isSafeInteger(index) || (index as number) < 0) throw new Error("Invalid repository index.");
  if (db.prepare("SELECT id FROM projects WHERE id = ?").get(manifest.projectId)) throw new Error("Project identity already exists.");
  if (db.prepare("SELECT project_id FROM project_portable_locations WHERE folder = ?").get(root)) throw new Error("Folder already bound.");

  const staging = new SqliteDatabase(":memory:");
  try {
    staging.exec(MIGRATION_SQL);
    runIncrementalMigrations(staging);
    const stage = staging.transaction(() => {
      insertSnapshotRows(staging, snapshot);
      assertSnapshotOwnership(staging, snapshot);
    });
    stage();
  } finally { staging.close(); }

  const project = snapshot.tables.projects[0];
  const repositories = JSON.parse(String(project.repositories_json)) as Array<{ url?: string }>;
  const oldUrl = repositories[index as number]?.url;
  if (typeof oldUrl !== "string" || !oldUrl.startsWith("file://")) {
    throw new Error("Snapshot does not identify its local repository.");
  }
  for (const [position, repository] of repositories.entries()) {
    if (typeof repository.url !== "string") throw new Error("Invalid repository reference.");
    if (position === index) continue;
    if (repository.url.startsWith("file://") || isAbsolute(repository.url)) {
      const path = repository.url.startsWith("file://") ? fileURLToPath(repository.url) : repository.url;
      if (!authorizeLocalRepository) throw new Error("Additional local repositories require an authorized folder.");
      authorizeLocalRepository(path);
    }
  }
  const newUrl = pathToFileURL(root).href;
  repositories[index as number].url = newUrl;
  project.repositories_json = JSON.stringify(repositories);
  for (const item of snapshot.tables.work_items) if (item.repository === oldUrl) item.repository = newUrl;
  // Live leases and conversation turns belong to the source installation.
  for (const job of snapshot.tables.jobs) {
    job.lease_id = null;
    job.lease_expires_at = null;
    job.worker_id = null;
    if (["queued", "leased", "running"].includes(String(job.status))) job.status = "paused";
  }
  for (const conversation of snapshot.tables.conversations) conversation.active_turn_json = null;
  const importRows = db.transaction(() => {
    insertSnapshotRows(db, snapshot, true);
    db.prepare("INSERT INTO project_portable_locations (project_id, folder, repository_index, last_snapshot, dirty) VALUES (?, ?, ?, ?, 1)")
      .run(manifest.projectId, root, index, manifest.snapshotId);
  });
  importRows.immediate();
  return manifest.projectId;
}

/** Stop publishing without deleting the portable copy or installation records. */
export function unbindProjectFolder(db: Sqlite, projectId: string): ReturnType<typeof projectFolderStatus> {
  db.prepare("DELETE FROM project_portable_locations WHERE project_id = ?").run(projectId);
  return projectFolderStatus(db, projectId);
}

export function retryProjectFolder(db: Sqlite, projectId: string): ReturnType<typeof projectFolderStatus> {
  const entry = location(db, projectId);
  if (!entry) throw new Error("Project has no bound folder.");
  if (entry.dirty) {
    syncing.add(db);
    try { syncLocation(db, entry); }
    catch (error) {
      const message = error instanceof Error ? error.message : "Project persistence failed.";
      db.prepare("UPDATE project_portable_locations SET last_error = ? WHERE project_id = ?").run(message, projectId);
      throw error;
    } finally { syncing.delete(db); }
  }
  return projectFolderStatus(db, projectId);
}
