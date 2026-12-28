import type { Hono } from "hono";
import type { Store } from "../persistence/store.js";
import { currentProjectContext, parseContextDeclarations, refreshProjectContext } from "../application/project-context.js";

export function registerProjectContextRoutes(app: Hono, store: Store): void {
  app.get("/api/v1/projects/:idOrSlug/context", (c) => {
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    return c.json(currentProjectContext(project));
  });
  app.post("/api/v1/projects/:idOrSlug/context/refresh", (c) => {
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    const updated = store.updateProject(project.id, { projectContext: refreshProjectContext(project) });
    return c.json(currentProjectContext(updated));
  });
  app.patch("/api/v1/projects/:idOrSlug/context", async (c) => {
    const project = store.getProjectByIdOrSlug(c.req.param("idOrSlug"));
    if (!project) return c.json({ error: "Project not found." }, 404);
    try {
      const declarations = parseContextDeclarations(await c.req.json());
      const updated = store.updateProject(project.id, { projectContext: refreshProjectContext(project, declarations) });
      return c.json(currentProjectContext(updated));
    } catch (error) {
      return c.json({ error: error instanceof Error ? error.message : "Invalid context." }, 400);
    }
  });
}
