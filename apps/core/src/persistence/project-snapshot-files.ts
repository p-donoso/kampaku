import { createHash, randomUUID } from "node:crypto";
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync,
  rmdirSync, unlinkSync, writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { isPortableUuid, type ProjectManifest } from "./project-portability.js";
import type { ProjectSnapshot } from "./project-snapshot.js";

// Each table belongs to exactly one file. The manifest selects an immutable generation.
export const SNAPSHOT_GROUPS = {
  project: ["projects", "shipments", "roadmap_milestones"],
  work: ["goals", "tasks", "jobs", "job_results", "work_items", "delegation_events"],
  agents: ["agents", "skills", "agent_skills", "agent_memories"],
  knowledge: ["project_documents", "wiki_page_comments"],
  conversations: ["conversations", "chat_messages"],
  decisions: ["agent_questions", "agent_blockages", "scope_refusals", "scope_requests", "post_action_reviews"],
  history: ["work_item_journal_entries", "events"],
} as const;

type Group = keyof typeof SNAPSHOT_GROUPS;
const groups = Object.keys(SNAPSHOT_GROUPS) as Group[];
const MAX_BYTES = 64 * 1024 * 1024;

function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

export function atomicWrite(path: string, content: string): void {
  const temporary = path + "." + randomUUID() + ".tmp";
  const fd = openSync(temporary, "wx", 0o600);
  try {
    try { writeFileSync(fd, content, "utf8"); fsyncSync(fd); } finally { closeSync(fd); }
    renameSync(temporary, path);
    const directory = openSync(dirname(path), "r");
    try { fsyncSync(directory); } finally { closeSync(directory); }
  } finally {
    if (existsSync(temporary)) unlinkSync(temporary);
  }
}

function generation(directory: string, id: string, create: boolean): string {
  if (!isPortableUuid(id)) throw new Error("Invalid snapshot identity.");
  const root = join(directory, "snapshots");
  const path = join(root, id);
  for (const dir of [root, path]) {
    if (create && !existsSync(dir)) {
      mkdirSync(dir, { mode: 0o700 });
      const parent = openSync(dirname(dir), "r");
      try { fsyncSync(parent); } finally { closeSync(parent); }
    }
    const info = lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink()) throw new Error("Invalid snapshot directory.");
  }
  return path;
}

export function readStateFile(path: string): string {
  const info = lstatSync(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > MAX_BYTES) {
    throw new Error("Invalid or oversized project state file.");
  }
  return readFileSync(path, "utf8");
}

export function writeSnapshotFiles(directory: string, snapshot: ProjectSnapshot, repositoryIndex: number): string {
  const path = generation(directory, snapshot.manifest.snapshotId, true);
  const hashes: Record<string, string> = {};
  const covered = groups.flatMap((group) => [...SNAPSHOT_GROUPS[group]]);
  if (new Set(covered).size !== covered.length ||
      covered.length !== Object.keys(snapshot.tables).length || covered.some((table) => !snapshot.tables[table])) {
    throw new Error("Snapshot groups do not cover all tables.");
  }
  let size = 0;
  for (const group of groups) {
    const tables = Object.fromEntries(SNAPSHOT_GROUPS[group].map((table) => [table, snapshot.tables[table]]));
    const content = JSON.stringify(tables);
    size += Buffer.byteLength(content);
    if (size > MAX_BYTES) throw new Error("Project snapshot exceeds the size limit.");
    hashes[group] = digest(content);
    atomicWrite(join(path, group + ".json"), content);
  }
  const index = JSON.stringify({ repositoryIndex, hashes });
  atomicWrite(join(path, "index.json"), index);
  return digest(index);
}

export function readSnapshotFiles(directory: string, manifest: ProjectManifest): {
  snapshot: ProjectSnapshot; repositoryIndex: number; hash: string;
} {
  const path = generation(directory, manifest.snapshotId, false);
  const indexText = readStateFile(join(path, "index.json"));
  const index = JSON.parse(indexText) as { repositoryIndex?: unknown; hashes?: Record<string, unknown> };
  if (!index || !Number.isSafeInteger(index.repositoryIndex) || Number(index.repositoryIndex) < 0 ||
      !index.hashes || Object.keys(index.hashes).length !== groups.length) {
    throw new Error("Invalid project snapshot index.");
  }
  const tables: ProjectSnapshot["tables"] = {};
  let size = 0;
  for (const group of groups) {
    const content = readStateFile(join(path, group + ".json"));
    size += Buffer.byteLength(content);
    if (size > MAX_BYTES || digest(content) !== index.hashes[group]) {
      throw new Error("Project snapshot checksum or size is invalid.");
    }
    const part = JSON.parse(content) as ProjectSnapshot["tables"];
    const expected: readonly string[] = SNAPSHOT_GROUPS[group];
    if (!part || typeof part !== "object" || Object.keys(part).length !== expected.length ||
        expected.some((table) => !Object.hasOwn(part, table))) {
      throw new Error("Invalid project snapshot group.");
    }
    Object.assign(tables, part);
  }
  return { snapshot: { manifest, tables }, repositoryIndex: Number(index.repositoryIndex), hash: digest(indexText) };
}

export function removeSnapshotFiles(directory: string, id: string): void {
  const path = generation(directory, id, false);
  for (const name of [...groups.map((group) => group + ".json"), "index.json"]) {
    const file = join(path, name);
    if (existsSync(file) && lstatSync(file).isFile()) unlinkSync(file);
  }
  rmdirSync(path);
}
