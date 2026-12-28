import { expect, test } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const coreURL = process.env.PLAYWRIGHT_CORE_URL ??
  `http://127.0.0.1:${process.env.PLAYWRIGHT_CORE_PORT ?? "28081"}`;

test("a relocated project imports into the operator UI", async ({ page, request }) => {
  const root = mkdtempSync(join(tmpdir(), "kampaku-folder-e2e-"));
  const source = join(root, "source");
  const moved = join(root, "moved");
  mkdirSync(source);
  let projectId: string | undefined;
  let grantId: string | undefined;
  try {
    // Create the source installation independently of the browser's Core.
    const fixture = execFileSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", `
      import { createDb } from "./src/persistence/db.ts";
      import { bindProjectFolder } from "./src/persistence/project-folder.ts";
      import { AgentStore, KAMPAKU_AGENT_ID } from "./src/persistence/agent-store.ts";
      import { randomUUID } from "node:crypto";
      import { pathToFileURL } from "node:url";
      const { db: connectionDb, sqlite, close } = createDb(process.env.FIXTURE_DB);
      sqlite.prepare("INSERT INTO bootstrap_state (key, value_json) VALUES ('filesystem_settings', ?)")
        .run(JSON.stringify({ folders: [{ id: "fixture", path: process.env.FIXTURE_FOLDER }] }));
      const id = randomUUID(), now = new Date().toISOString();
      const agents = new AgentStore(connectionDb);
      const lead = agents.createSubAgent({ slug: "portable-browser-lead", name: "Portable browser lead",
        parentId: KAMPAKU_AGENT_ID, responsibilities: "Lead", systemPrompt: "Lead" });
      sqlite.prepare("INSERT INTO projects (id, slug, name, status, repositories_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(id, "portable-browser", "Portable browser", "planning", JSON.stringify([{url: pathToFileURL(process.env.FIXTURE_FOLDER).href}]), now, now);
      sqlite.prepare("UPDATE projects SET project_lead_agent_id = ? WHERE id = ?").run(lead.id, id);
      sqlite.prepare("INSERT INTO project_documents (id, project_id, slug, title, content_md, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
        .run(randomUUID(), id, "portable-page", "Restored wiki page", "Portable knowledge", now, now);
      sqlite.prepare("INSERT INTO work_items (id, project_id, title, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)")
        .run(randomUUID(), id, "Restored work item", "todo", now, now);
      sqlite.prepare("INSERT INTO work_item_journal_entries (id, project_id, work_item_id, anchor_work_item_id, kind, title, body, occurred_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
        .run(randomUUID(), id, sqlite.prepare("SELECT id FROM work_items WHERE project_id = ?").get(id).id,
          sqlite.prepare("SELECT id FROM work_items WHERE project_id = ?").get(id).id, "note", "Restored journal", "Portable history", now);
      bindProjectFolder(sqlite, id, process.env.FIXTURE_FOLDER);
      close();
      process.stdout.write(id);
    `], {
      cwd: resolve(__dirname, "../../core"),
      env: { ...process.env, FIXTURE_DB: join(root, "source.db"), FIXTURE_FOLDER: source },
      encoding: "utf8", timeout: 60_000,
    }).trim();
    projectId = fixture;
    const { cpSync } = await import("node:fs");
    cpSync(source, moved, { recursive: true });
    const grant = await request.post(`${coreURL}/api/v1/settings/filesystem/folders`, { data: { path: root } });
    expect(grant.ok(), await grant.text()).toBeTruthy();
    const settings = await grant.json();
    grantId = settings.folders.find((folder: { path: string; id: string }) => folder.path === root)?.id;

    await page.goto("/projects");
    await page.getByLabel("Import project folder").fill(moved);
    await page.getByRole("button", { name: "Import", exact: true }).click();
    const row = page.locator("table tbody tr").filter({ hasText: "portable-browser" }).first();
    await expect(row).toBeVisible({ timeout: 20_000 });
    await row.getByRole("button", { name: /Portable browser/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Restored work item", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Agents", exact: false }).click();
    await expect(dialog.getByText("Portable browser lead", { exact: true }).first()).toBeVisible();
    await dialog.getByRole("button", { name: "Wiki", exact: true }).click();
    await expect(dialog.getByRole("heading", { name: "Restored wiki page", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Summary", exact: true }).click();
    await expect(dialog.getByText(moved, { exact: false }).first()).toBeVisible();
    await expect(dialog.getByText("Project folder persistence")).toBeVisible();
    await dialog.getByRole("button", { name: "Journal", exact: true }).click();
    await expect(dialog.getByText("Restored journal")).toBeVisible({ timeout: 20_000 });
  } finally {
    if (projectId) await request.post(`${coreURL}/api/v1/projects/${projectId}/folder-persistence/unbind`);
    if (grantId) await request.delete(`${coreURL}/api/v1/settings/filesystem/folders/${grantId}`);
    rmSync(root, { recursive: true, force: true });
  }
});
