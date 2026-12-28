import type { Hono } from "hono";
import type { Store } from "../persistence/store.js";
import { sqliteFor, type Db } from "../persistence/db.js";
import { assertPathWritable, getFilesystemSettings, normalizeFolderPath } from "../application/settings/filesystem.js";
import { bindProjectFolder, importProjectFolder, projectFolderStatus, unbindProjectFolder, retryProjectFolder } from "../persistence/project-folder.js";

export function registerProjectFolderRoutes(app: Hono, store: Store, db?: Db): void {
  function folderPath(value: unknown): string {
    if (typeof value !== "string" || !value.trim()) throw new Error("A project folder is required.");
    const folder = normalizeFolderPath(value);
    assertPathWritable(folder, getFilesystemSettings(store));
    return folder;
  }
  function message(error: unknown): string {
    return error instanceof Error ? error.message : "Project folder operation failed.";
  }

  app.post("/api/v1/projects/import-folder", async (c) => {
    if (!db) return c.json({ error: "Persistence is unavailable." }, 503);
    try {
      const body = await c.req.json<{ folder?: unknown }>();
      const id = importProjectFolder(sqliteFor(db), folderPath(body.folder), (path) => { folderPath(path); });
      return c.json({ project: store.getProject(id) }, 201);
    } catch (error) { return c.json({ error: message(error) }, 400); }
  });

  app.get("/api/v1/projects/:idOrSlug/folder-persistence", (c) => {
    if (!db) return c.json({ error: "Persistence is unavailable." }, 503);
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    return c.json(projectFolderStatus(sqliteFor(db), project.id));
  });

  app.post("/api/v1/projects/:idOrSlug/folder-persistence", async (c) => {
    if (!db) return c.json({ error: "Persistence is unavailable." }, 503);
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    try {
      const body = await c.req.json<{ folder?: unknown }>();
      return c.json(bindProjectFolder(sqliteFor(db), project.id, folderPath(body.folder)));
    } catch (error) { return c.json({ error: message(error) }, 400); }
  });
  app.post("/api/v1/projects/:idOrSlug/folder-persistence/retry", (c) => {
    if (!db) return c.json({ error: "Persistence is unavailable." }, 503);
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    try { return c.json(retryProjectFolder(sqliteFor(db), project.id)); }
    catch (error) { return c.json({ error: message(error) }, 409); }
  });

  app.post("/api/v1/projects/:idOrSlug/folder-persistence/unbind", (c) => {
    if (!db) return c.json({ error: "Persistence is unavailable." }, 503);
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    return c.json(unbindProjectFolder(sqliteFor(db), project.id));
  });
}
