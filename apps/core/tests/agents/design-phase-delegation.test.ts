import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore, KAMPAKU_AGENT_ID } from "../../src/persistence/agent-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { Store } from "../../src/persistence/store.js";
import { executeDelegateToAgent } from "../../src/agents/runtime/tools/delegate-to-agent.js";
import type { KampakuToolContext } from "../../src/agents/runtime/tools/index.js";

/**
 * Measured 2026-12-22 on suite 25 `s25r58` beat 2: a design-first order ("Before writing code, tell me what
 * design decisions you need from me… Do not start executing") was delegated to `kampaku-manager`, which
 * created project `s25r58` + a work item before the stack was answered and routed the stack question to
 * itself instead of the emperor (F-330). The front office owns clarification; the design phase is not
 * delegable, and the request text now travels into nested tool scopes so the create_project guard applies there.
 */
describe("design-first requests are not delegated around the seed guard", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function setup() {
    dir = mkdtempSync(join(tmpdir(), "kampaku-design-delegation-"));
    const { db } = createDb(join(dir, "test.db"));
    const agentStore = new AgentStore(db);
    const store = new Store(db);
    const pmStore = new PmStore(db);
    const manager = agentStore.createSubAgent({
      slug: "kampaku-manager",
      name: "Manager",
      parentId: KAMPAKU_AGENT_ID,
      responsibilities: "Manage platform work",
      systemPrompt: "Manage",
    });
    const ctx = { agentStore, store, pmStore } as unknown as KampakuToolContext;
    const requestText =
      "I want a new product, separate from this platform. Before writing code, tell me what design decisions " +
      "you need from me, propose how the work is staffed, and show me how you will verify it. Do not start executing.";
    return { ctx, manager, requestText };
  }

  it("refuses delegating project/lead creation and asking the emperor a design question", async () => {
    const { ctx, manager, requestText } = setup();

    await expect(
      executeDelegateToAgent(
        ctx,
        {
          agent_slug: manager.slug,
          objective: "Create the s25r58 project container with the lead s25r58-lead at the checkout.",
        },
        { agentId: KAMPAKU_AGENT_ID, requestText },
      ),
    ).rejects.toThrow(/Ask the emperor directly with a <kampaku-question>/i);

    await expect(
      executeDelegateToAgent(
        ctx,
        {
          agent_slug: manager.slug,
          objective: "Now we need the emperor's first design decision: ask them to choose the stack.",
        },
        { agentId: KAMPAKU_AGENT_ID, requestText },
      ),
    ).rejects.toThrow(/do not delegate the design question/i);
  });
});
