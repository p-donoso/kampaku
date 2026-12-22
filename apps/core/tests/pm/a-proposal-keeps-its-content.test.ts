import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore, KAMPAKU_AGENT_ID } from "../../src/persistence/agent-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { WikiStore } from "../../src/persistence/wiki-store.js";
import { Store } from "../../src/persistence/store.js";
import { approveWikiEdit, proposeWikiEdit } from "../../src/application/wiki/wiki.js";

/**
 * **A pending proposal's body is not an empty document.** Measured 2026-12-22 on suite 25 `s25r54` beat 3
 * (F-325): `propose_wiki_page` stored the 2 072-character design-decisions proposal in `proposed_content_md`
 * and `content_md` stayed empty; the project overview read only `content_md`, so the durable decisions looked
 * like an empty pending document until the lead approved the page.
 */
describe("a pending wiki proposal exposes its proposed body on the project overview", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("keeps the proposal content readable before approval and moves it to contentMd on approval", () => {
    dir = mkdtempSync(join(tmpdir(), "kampaku-proposal-content-"));
    const { db } = createDb(join(dir, "test.db"));
    const agents = new AgentStore(db);
    const pm = new PmStore(db);
    const wiki = new WikiStore(db);
    const store = new Store(db);
    const now = new Date().toISOString();
    store.createProject({
      id: "project-1",
      slug: "demo",
      name: "Demo",
      status: "active",
      repositories: [],
      createdAt: now,
      updatedAt: now,
    });
    const lead = agents.createSubAgent({
      slug: "demo-lead",
      name: "Demo Lead",
      parentId: KAMPAKU_AGENT_ID,
      responsibilities: "Lead",
      systemPrompt: "Lead",
    });
    store.updateProjectPlanning("project-1", { projectLeadAgentId: lead.id });

    proposeWikiEdit(store, wiki, agents, "demo", "design-decisions", {
      agentSlug: "kampaku",
      title: "Design Decisions",
      contentMd: "# Design Decisions\nUse Go 1.23 and HTTP/REST.",
      maturity: "shipped",
    });

    const pending = pm.getProjectOverview(store.getProject("project-1")!).documents.find(
      (doc) => doc.slug === "design-decisions",
    );
    expect(pending).toMatchObject({
      status: "pending_approval",
      contentMd: "",
      proposedContentMd: "# Design Decisions\nUse Go 1.23 and HTTP/REST.",
    });

    approveWikiEdit(store, wiki, agents, "demo", "design-decisions", lead.slug);
    const published = pm.getProjectOverview(store.getProject("project-1")!).documents.find(
      (doc) => doc.slug === "design-decisions",
    );
    expect(published?.status).toBe("published");
    expect(published?.contentMd).toContain("Go 1.23");
    expect(published?.proposedContentMd).toBeUndefined();
  });
});
