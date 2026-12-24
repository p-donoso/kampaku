import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { releaseUnaccountedBlock } from "../../src/application/pm/block-release.js";
import { createProject } from "../../src/application/projects.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { createDb } from "../../src/persistence/db.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";

/**
 * **A command must read the status the surfaces show (BOARD F-131).**
 *
 * Measured on suite 15's `s15r1`: a milestone container with every child `done` read `blocked` while its stored
 * column was `todo`, and `kampaku projects release` answered *"reads todo, not blocked: there is no block to
 * release"* — the operator followed the product's own instruction and was refused for the wrong reason.
 *
 * The release path now computes the same derived status the overview renders. A container whose stored column is
 * not blocked but whose tree is blocked names what it is waiting on; a container stored `blocked` with every
 * child done is released to the status its children derive.
 */
describe("a blocked container reads the same on every surface", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
  });

  function fixture() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f131-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const agentStore = new AgentStore(db);
    const journalStore = new JournalStore(db, pmStore);
    const project = createProject(store, { slug: "textstats", name: "textstats", status: "active" });
    return { pmStore, agentStore, journalStore, project };
  }

  function item(
    f: ReturnType<typeof fixture>,
    input: { id: string; title: string; status: "todo" | "blocked" | "done"; parentId?: string },
  ) {
    const now = new Date().toISOString();
    f.pmStore.createWorkItem({
      id: input.id,
      projectId: f.project.id,
      parentId: input.parentId,
      title: input.title,
      status: input.status,
      priority: 0,
      sortOrder: 0,
      acceptanceCriteria: [],
      dependsOn: [],
      createdAt: now,
      updatedAt: now,
    });
  }

  it("releases a container stored blocked whose children are all done", () => {
    const f = fixture();
    item(f, { id: "milestone", title: "Milestone 1 — frequency core", status: "blocked" });
    item(f, { id: "leaf-a", title: "Add tokenize()", status: "done", parentId: "milestone" });
    item(f, { id: "leaf-b", title: "Add word_frequencies()", status: "done", parentId: "milestone" });

    const released = releaseUnaccountedBlock(
      { pmStore: f.pmStore, journalStore: f.journalStore, agentStore: f.agentStore },
      { workItemId: "milestone", by: "operator", notes: "Every child is done and no rule accounts for the block." },
    );

    expect(released.statusBefore).toBe("blocked");
    expect(released.status).toBe("done");
    expect(f.pmStore.getWorkItem("milestone")?.status).toBe("done");
  });

  it("names the child instead of claiming there is no block when the tree is blocked", () => {
    const f = fixture();
    item(f, { id: "milestone", title: "Milestone 1 — frequency core", status: "todo" });
    item(f, { id: "leaf-a", title: "Add tokenize()", status: "done", parentId: "milestone" });
    item(f, { id: "leaf-b", title: "Add word_frequencies()", status: "blocked", parentId: "milestone" });

    expect(() =>
      releaseUnaccountedBlock(
        { pmStore: f.pmStore, journalStore: f.journalStore, agentStore: f.agentStore },
        { workItemId: "milestone", by: "operator", notes: "Releasing the container." },
      ),
    ).toThrow(/blocked in the tree/);
    try {
      releaseUnaccountedBlock(
        { pmStore: f.pmStore, journalStore: f.journalStore, agentStore: f.agentStore },
        { workItemId: "milestone", by: "operator", notes: "Releasing the container." },
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      expect(message, "the refusal names what the container is waiting on").toContain("Add word_frequencies()");
      expect(message, "and not the wrong 'no block' sentence").not.toContain("not blocked: there is no block");
    }
  });
});
