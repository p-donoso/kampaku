import { afterEach, describe, expect, it } from "vitest";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import SqliteDatabase from "better-sqlite3";
import { AgentStore, KAMPAKU_AGENT_ID } from "../../src/persistence/agent-store.js";
import { createProject as createProjectApplication } from "../../src/application/projects.js";
import { Store } from "../../src/persistence/store.js";
import { readSnapshotFiles, SNAPSHOT_GROUPS } from "../../src/persistence/project-snapshot-files.js";
import { createDb } from "../../src/persistence/db.js";
import { bindProjectFolder, importProjectFolder, projectFolderStatus, retryProjectFolder, unbindProjectFolder } from "../../src/persistence/project-folder.js";

const dirs: string[] = [];
function temp(): string {
  const path = mkdtempSync(join(tmpdir(), "kampaku-portable-"));
  dirs.push(path);
  return path;
}
function snapshotDirectory(folder: string, id: string): string {
  return join(folder, ".kampaku", "snapshots", id);
}
function snapshotText(folder: string, manifest: { snapshotId: string }): string {
  const directory = snapshotDirectory(folder, manifest.snapshotId);
  return Object.keys(SNAPSHOT_GROUPS).map((group) => readFileSync(join(directory, group + ".json"), "utf8")).join("\n");
}
function changeGroup(folder: string, id: string, group: string, content: string): void {
  const directory = snapshotDirectory(folder, id);
  writeFileSync(join(directory, group + ".json"), content);
  const indexPath = join(directory, "index.json");
  const index = JSON.parse(readFileSync(indexPath, "utf8"));
  index.hashes[group] = createHash("sha256").update(content).digest("hex");
  writeFileSync(indexPath, JSON.stringify(index));
}
function createPortableDb(path: string, folder: string) {
  const connection = createDb(path);
  connection.sqlite.prepare("INSERT INTO bootstrap_state (key, value_json) VALUES ('filesystem_settings', ?)")
    .run(JSON.stringify({ folders: [{ id: "test", path: folder }] }));
  return connection;
}
function project(db: ReturnType<typeof createDb>["sqlite"], folder: string, slug: string): string {
  const id = randomUUID();
  const now = new Date().toISOString();
  db.prepare("INSERT INTO projects (id, slug, name, status, repositories_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(id, slug, slug, "planning", JSON.stringify([{ url: pathToFileURL(folder).href, role: "web" }]), now, now);
  return id;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("portable project folders", () => {
  it("publishes committed changes and imports a relocated folder into a separate installation", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    const id = project(source.sqlite, folder, "portable");
    const other = project(source.sqlite, root, "other");
    const now = new Date().toISOString();
    source.sqlite.prepare("INSERT INTO work_items (id, project_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), id, "First", "todo", now, now);
    source.sqlite.prepare("INSERT INTO work_items (id, project_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), other, "Private other project", "todo", now, now);
    const initial = bindProjectFolder(source.sqlite, id, folder);
    expect(initial.snapshotId).toBeTruthy();
    source.sqlite.prepare("UPDATE work_items SET title = ? WHERE project_id = ?").run("Updated", id);
    const status = projectFolderStatus(source.sqlite, id);
    expect(status.dirty).toBe(false);
    expect(status.snapshotId).not.toBe(initial.snapshotId);
    const manifest = JSON.parse(readFileSync(join(folder, ".kampaku", "manifest.json"), "utf8"));
    const raw = snapshotText(folder, manifest);
    expect(raw).toContain("Updated");
    expect(raw).not.toContain("Private other project");
    source.close();

    const moved = join(root, "moved");
    cpSync(folder, moved, { recursive: true });
    const destination = createPortableDb(join(root, "destination.db"), root);
    try {
      expect(importProjectFolder(destination.sqlite, moved)).toBe(id);
      expect(destination.sqlite.prepare("SELECT title FROM work_items WHERE project_id = ?").get(id)).toEqual({ title: "Updated" });
      expect(destination.sqlite.prepare("SELECT repositories_json FROM projects WHERE id = ?").get(id))
        .toEqual({ repositories_json: JSON.stringify([{ url: pathToFileURL(moved).href, role: "web" }]) });
      expect(() => importProjectFolder(destination.sqlite, moved)).toThrow(/already exists/);
    } finally { destination.close(); }
  });

  it("rejects an injected foreign row and leaves the destination unchanged", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    const id = project(source.sqlite, folder, "portable");
    bindProjectFolder(source.sqlite, id, folder);
    source.close();
    const manifest = JSON.parse(readFileSync(join(folder, ".kampaku", "manifest.json"), "utf8"));
    const file = join(snapshotDirectory(folder, manifest.snapshotId), "project.json");
    const group = JSON.parse(readFileSync(file, "utf8"));
    group.projects.push({ ...group.projects[0], id: randomUUID(), slug: "foreign" });
    changeGroup(folder, manifest.snapshotId, "project", JSON.stringify(group));
    const destination = createPortableDb(join(root, "destination.db"), root);
    try {
      expect(() => importProjectFolder(destination.sqlite, folder)).toThrow();
      expect(destination.sqlite.prepare("SELECT count(*) AS count FROM projects").get()).toEqual({ count: 0 });
    } finally { destination.close(); }
  });

  it("does not publish rolled-back writes or overwrite externally changed state", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    try {
      const id = project(source.sqlite, folder, "portable");
      const initial = bindProjectFolder(source.sqlite, id, folder);
      const transaction = source.sqlite.transaction(() => {
        source.sqlite.prepare("UPDATE projects SET name = ? WHERE id = ?").run("Rolled back", id);
        throw new Error("stop");
      });
      expect(transaction).toThrow("stop");
      expect(projectFolderStatus(source.sqlite, id).snapshotId).toBe(initial.snapshotId);
      const manifestPath = join(folder, ".kampaku", "manifest.json");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
      writeFileSync(manifestPath, JSON.stringify({ ...manifest, snapshotId: randomUUID() }));
      expect(() => source.sqlite.prepare("UPDATE projects SET name = ? WHERE id = ?").run("Changed", id)).toThrow(/synchronization failed/);
      expect(projectFolderStatus(source.sqlite, id).dirty).toBe(true);
    } finally { source.close(); }
  });
  it("restores unassigned project seats and shared skills, while pausing live jobs", () => {
    const root = temp();
    const folder = join(root, "checkout with spaces");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    const agents = new AgentStore(source.db);
    const lead = agents.createSubAgent({
      slug: "portable-lead", name: "Lead", parentId: KAMPAKU_AGENT_ID,
      responsibilities: "Lead project", systemPrompt: "Lead",
    });
    const seat = agents.createSubAgent({
      slug: "portable-seat", name: "Seat", parentId: lead.id,
      responsibilities: "Work", systemPrompt: "Work",
    });
    const id = project(source.sqlite, folder, "portable");
    source.sqlite.prepare("UPDATE projects SET project_lead_agent_id = ? WHERE id = ?").run(lead.id, id);
    source.sqlite.prepare("INSERT INTO skills (slug, name, description, capabilities_json, tools_json, prompt_fragment) VALUES (?, ?, ?, ?, ?, ?)")
      .run("shared-check", "Check", "Check", "[]", "[]", "");
    source.sqlite.prepare("INSERT INTO agent_skills (agent_id, skill_slug) VALUES (?, ?)").run(seat.id, "shared-check");
    const goal = randomUUID(), task = randomUUID(), job = randomUUID();
    const now = new Date().toISOString();
    source.sqlite.prepare("INSERT INTO goals (id, project_id, objective, status, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(goal, id, "Goal", "active", now);
    source.sqlite.prepare("INSERT INTO tasks (id, goal_id, title, status, input_json) VALUES (?, ?, ?, ?, ?)")
      .run(task, goal, "Task", "active", "{}");
    source.sqlite.prepare("INSERT INTO jobs (id, task_id, status, lease_id, worker_id, capabilities_json, input_json) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(job, task, "running", "live-lease-value", "worker", "[]", "{}");
    source.sqlite.prepare("INSERT INTO events (id, event_type, correlation_id, payload_json, occurred_at) VALUES (?, ?, ?, ?, ?)")
      .run(randomUUID(), "job.leased", job, JSON.stringify({ leaseId: "live-lease-value" }), now);
    const status = bindProjectFolder(source.sqlite, id, folder);
    const content = snapshotText(folder, { snapshotId: status.snapshotId! });
    expect(content).not.toContain("live-lease-value");
    source.close();
    const destination = createPortableDb(join(root, "destination.db"), root);
    try {
      importProjectFolder(destination.sqlite, folder);
      expect(destination.sqlite.prepare("SELECT id FROM agents WHERE id = ?").get(seat.id)).toEqual({ id: seat.id });
      expect(destination.sqlite.prepare("SELECT skill_slug FROM agent_skills WHERE agent_id = ?").get(seat.id))
        .toEqual({ skill_slug: "shared-check" });
      expect(destination.sqlite.prepare("SELECT status, lease_id, worker_id FROM jobs WHERE id = ?").get(job))
        .toEqual({ status: "paused", lease_id: null, worker_id: null });
      expect(destination.sqlite.prepare("SELECT repositories_json FROM projects WHERE id = ?").get(id))
        .toEqual({ repositories_json: JSON.stringify([{ url: pathToFileURL(folder).href, role: "web" }]) });
    } finally { destination.close(); }
  });

  it("recovers a committed write after interruption and can detach a conflicted folder", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const dbPath = join(root, "source.db");
    const source = createPortableDb(dbPath, root);
    const id = project(source.sqlite, folder, "portable");
    bindProjectFolder(source.sqlite, id, folder);
    source.close();
    const interrupted = new SqliteDatabase(dbPath);
    interrupted.prepare("UPDATE projects SET name = ? WHERE id = ?").run("Recovered", id);
    interrupted.close();
    const recovered = createDb(dbPath);
    try {
      expect(projectFolderStatus(recovered.sqlite, id).dirty).toBe(false);
      const manifest = JSON.parse(readFileSync(join(folder, ".kampaku", "manifest.json"), "utf8"));
      expect(snapshotText(folder, manifest)).toContain("Recovered");
      expect(unbindProjectFolder(recovered.sqlite, id).folder).toBeNull();
      recovered.sqlite.prepare("UPDATE projects SET name = ? WHERE id = ?").run("Detached", id);
      expect(JSON.parse(readFileSync(join(folder, ".kampaku", "manifest.json"), "utf8")).snapshotId).toBe(manifest.snapshotId);
    } finally { recovered.close(); }
  });

  it("publishes task identifiers without treating their suffix as an API key", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    try {
      const id = project(source.sqlite, folder, "portable");
      const initial = bindProjectFolder(source.sqlite, id, folder);
      const task = "task-involves-reviewing-the-existing-code task-12345678-1234-1234-1234-123456789012";
      expect(() => source.sqlite.prepare("UPDATE projects SET description = ? WHERE id = ?")
        .run(task, id)).not.toThrow();
      const published = projectFolderStatus(source.sqlite, id);
      expect(published.snapshotId).not.toBe(initial.snapshotId);
      expect(snapshotText(folder, { snapshotId: published.snapshotId! })).toContain(task);
      expect(() => source.sqlite.prepare("UPDATE projects SET description = ? WHERE id = ?")
        .run("sk-12345678901234567890", id)).toThrow(/credential/);
      expect(() => source.sqlite.prepare("UPDATE projects SET description = ? WHERE id = ?")
        .run("prefixsk-12345678901234567890", id)).toThrow(/credential/);
      unbindProjectFolder(source.sqlite, id);
    } finally { source.close(); }
  });

  it("refuses to publish credentials and keeps the last valid snapshot", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    try {
      const id = project(source.sqlite, folder, "portable");
      const initial = bindProjectFolder(source.sqlite, id, folder);
      expect(() => source.sqlite.prepare("UPDATE projects SET description = ? WHERE id = ?")
        .run("-----BEGIN PRIVATE KEY-----", id)).toThrow(/credential/);
      expect(projectFolderStatus(source.sqlite, id)).toMatchObject({ snapshotId: initial.snapshotId, dirty: true });
      expect(JSON.parse(readFileSync(join(folder, ".kampaku", "manifest.json"), "utf8")).snapshotId).toBe(initial.snapshotId);
      unbindProjectFolder(source.sqlite, id);
    } finally { source.close(); }
  });

  it("retries a failed publication after the data is corrected", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    try {
      const id = project(source.sqlite, folder, "portable");
      bindProjectFolder(source.sqlite, id, folder);
      expect(() => source.sqlite.prepare("UPDATE projects SET description = ? WHERE id = ?")
        .run("-----BEGIN PRIVATE KEY-----", id)).toThrow();
      const repair = new SqliteDatabase(join(root, "source.db"));
      repair.prepare("UPDATE projects SET description = NULL WHERE id = ?").run(id);
      repair.close();
      expect(projectFolderStatus(source.sqlite, id).dirty).toBe(true);
      expect(retryProjectFolder(source.sqlite, id).dirty).toBe(false);
    } finally { source.close(); }
  });

  it("stops writing when the folder grant is revoked", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    try {
      const id = project(source.sqlite, folder, "portable");
      const initial = bindProjectFolder(source.sqlite, id, folder);
      source.sqlite.prepare("UPDATE bootstrap_state SET value_json = ? WHERE key = 'filesystem_settings'")
        .run(JSON.stringify({ folders: [] }));
      expect(() => source.sqlite.prepare("UPDATE projects SET name = ? WHERE id = ?").run("Changed", id))
        .toThrow(/outside allowed folders/);
      expect(projectFolderStatus(source.sqlite, id)).toMatchObject({ snapshotId: initial.snapshotId, dirty: true });
      expect(() => retryProjectFolder(source.sqlite, id)).toThrow(/outside allowed folders/);
      unbindProjectFolder(source.sqlite, id);
    } finally { source.close(); }
  });

  it("binds new projects to the first writable linked checkout", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    writeFileSync(join(folder, "README.md"), "Existing checkout");
    const connection = createPortableDb(join(root, "source.db"), root);
    try {
      const store = new Store(connection.db);
      const input = { slug: "portable", name: "Portable", repositories: [{ url: pathToFileURL(folder).href }] };
      const created = createProjectApplication(store, input, { workspaceRoot: join(root, "platform") });
      expect(projectFolderStatus(connection.sqlite, created.id).folder).toBe(folder);
      expect(() => createProjectApplication(store, { ...input, slug: "duplicate" }, { workspaceRoot: join(root, "platform") }))
        .toThrow(/Import it instead/);
      expect(store.getProjectBySlug("duplicate")).toBeUndefined();
    } finally { connection.close(); }
  });

  it("rejects missing or modified snapshot groups", () => {
    const root = temp();
    const folder = join(root, "checkout");
    mkdirSync(folder);
    const source = createPortableDb(join(root, "source.db"), root);
    const id = project(source.sqlite, folder, "portable");
    const status = bindProjectFolder(source.sqlite, id, folder);
    source.close();
    const manifest = JSON.parse(readFileSync(join(folder, ".kampaku", "manifest.json"), "utf8"));
    expect(Object.keys(SNAPSHOT_GROUPS).sort()).toEqual(["agents", "knowledge", "project", "tasks"]);
    expect(SNAPSHOT_GROUPS.tasks).toContain("work_item_journal_entries");
    expect(SNAPSHOT_GROUPS.tasks).toContain("conversations");
    expect(Object.keys(readSnapshotFiles(join(folder, ".kampaku"), manifest).snapshot.tables).length).toBeGreaterThan(10);
    writeFileSync(join(snapshotDirectory(folder, status.snapshotId!), "tasks.json"), "{}");
    const destination = createPortableDb(join(root, "destination.db"), root);
    try {
      expect(() => importProjectFolder(destination.sqlite, folder)).toThrow(/checksum/);
      expect(destination.sqlite.prepare("SELECT count(*) AS count FROM projects").get()).toEqual({ count: 0 });
    } finally { destination.close(); }
  });

});
