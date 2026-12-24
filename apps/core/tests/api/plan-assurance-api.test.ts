import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/api/app.js";
import { bootstrapProject } from "../../src/application/projects.js";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { ConversationStore } from "../../src/persistence/conversation-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * Suite 24's plan cuts through the public surface, not a library call.
 *
 * POST /api/v1/plans/validate reads the requirement records and the plan the caller holds. A requirement no
 * vertical slice covers and no scope decision explains is refused by id; a deferral with no reason is refused
 * by id. The route exists because the earlier contract was only a pure function — a rejection reachable from no
 * public route is a rejection an operator cannot meet (suite 24's anti-oracle rule).
 */
describe("POST /api/v1/plans/validate (suite 24 cuts 4–5)", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-plan-assurance-"));
    const config = loadConfig({
      dataDir,
      dbPath: join(dataDir, "kampaku.db"),
      workspaceRoot: join(dataDir, "workspace"),
      agentMode: "stub",
      plannerMode: "stub",
      coreUrl: "http://test",
    });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const agentStore = new AgentStore(db);
    const conversationStore = new ConversationStore(db);
    const pmStore = new PmStore(db);
    const skillStore = new SkillStore(db);
    bootstrapProject(store, config);
    const app = createApp(store, config, agentStore, pmStore, conversationStore, skillStore);
    return { app };
  }

  const requirements = [
    { id: "R1", description: "Parse a duration", critical: true },
    { id: "R2", description: "Reject a malformed duration", critical: true },
  ];
  const plan = (extra: Record<string, unknown> = {}) => ({
    work_items: [{
      title: "Land the parser",
      priority: 0,
      acceptance_criteria: ["`npm test` exits 0"],
    }],
    vertical_slices: [{
      id: "slice-1",
      title: "Parser",
      outcome: "Durations parse",
      requirement_ids: ["R1"],
      work_item_ids: ["Land the parser"],
      evidence_kinds: ["behavior"],
    }],
    ...extra,
  });

  async function post(app: ReturnType<typeof fixture>["app"], body: unknown) {
    return app.request("/api/v1/plans/validate", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  it("refuses an uncovered requirement by id", async () => {
    const { app } = fixture();
    const response = await post(app, { requirements, plan: plan() });
    expect(response.status).toBe(409);
    const body = await response.json() as { ok: boolean; issues: Array<{ code: string; requirementId?: string }> };
    expect(body.ok).toBe(false);
    expect(body.issues).toContainEqual(expect.objectContaining({
      code: "uncovered_requirement",
      requirementId: "R2",
    }));
  });

  it("refuses a deferral with no reason and names the requirement", async () => {
    const { app } = fixture();
    const response = await post(app, {
      requirements,
      plan: plan({ scope_decisions: [{ requirement_id: "R2", decision: "deferred" }] }),
    });
    expect(response.status).toBe(409);
    const body = await response.json() as { issues: Array<{ code: string; requirementId?: string }> };
    expect(body.issues).toContainEqual(expect.objectContaining({
      code: "scope_decision_without_reason",
      requirementId: "R2",
    }));
  });

  it("accepts an explicit deferral with a reason", async () => {
    const { app } = fixture();
    const response = await post(app, {
      requirements,
      plan: plan({ scope_decisions: [{ requirement_id: "R2", decision: "deferred", reason: "Next slice." }] }),
    });
    expect(response.status).toBe(200);
    const body = await response.json() as { ok: boolean };
    expect(body.ok).toBe(true);
  });

  it("normalizes an objective when no explicit requirement list is given", async () => {
    const { app } = fixture();
    const response = await post(app, {
      objective: "Parse a duration correctly.\nReject a malformed duration clearly.",
      plan: plan(),
    });
    expect(response.status).toBe(409);
  });
});
