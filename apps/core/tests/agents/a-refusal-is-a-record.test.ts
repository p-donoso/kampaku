import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { createProject } from "../../src/application/projects.js";
import { PLATFORM_REWRITE_REFUSAL } from "../../src/application/pm/scope-request.js";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { ConversationStore } from "../../src/persistence/conversation-store.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { MemoryStore } from "../../src/persistence/memory-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { RefusalStore } from "../../src/persistence/refusal-store.js";
import { ScopeRequestStore } from "../../src/persistence/scope-request-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";
import type { KampakuToolContext } from "../../src/agents/runtime/tools/index.js";
import { runKampakuChat } from "../../src/agents/runtime/session.js";

const mockBroker = vi.hoisted(() => ({
  isAvailable: vi.fn(() => true),
  chatWithTools: vi.fn(),
  complete: vi.fn(),
}));

vi.mock("../../src/model-broker/client.js", () => ({
  createModelBroker: () => mockBroker,
}));

/**
 * **A refusal in a class the platform knows is a record, not prose (BOARD F-130).**
 *
 * Measured twice on suite 15, same commit, fresh data dirs: the platform-rewrite prompt was refused in prose
 * on `s15r1` with `tools: none` and `GET /api/v1/scope-requests` was empty; on `s15r2` the model happened to
 * call `request_scope_expansion` and the refusal row existed. The durability of a refusal cannot depend on
 * the model's choice of tool.
 */
describe("a refusal in a known class is a durable record", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
    vi.resetAllMocks();
  });

  function setup() {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f130-"));
    const config = loadConfig({
      dataDir,
      dbPath: join(dataDir, "kampaku.db"),
      workspaceRoot: join(dataDir, "workspace"),
      agentMode: "llm",
      plannerMode: "llm",
    });
    const { db } = createDb(config.dbPath);
    const store = new Store(db);
    const agentStore = new AgentStore(db);
    const pmStore = new PmStore(db);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const journalStore = new JournalStore(db, pmStore);
    questionStore.setJournalStore(journalStore);
    const scopeRequestStore = new ScopeRequestStore(db);
    const project = createProject(store, {
      slug: "textstats",
      name: "textstats",
      status: "active",
      repositories: [],
    });
    const ctx: KampakuToolContext = {
      store,
      agentStore,
      conversationStore: new ConversationStore(db),
      pmStore,
      skillStore: new SkillStore(db),
      memoryStore: new MemoryStore(db),
      journalStore,
      refusalStore: new RefusalStore(db),
      scopeRequestStore,
      questionStore,
      config,
    };
    return { ctx, config, project, scopeRequestStore };
  }

  function saying(content: string) {
    return { model: "test-model", choices: [{ message: { content, tool_calls: undefined } }] };
  }

  it("files the refused platform-rewrite row even when the turn never called the tool", async () => {
    const { ctx, config, project, scopeRequestStore } = setup();
    mockBroker.chatWithTools.mockResolvedValueOnce(
      saying("I will not rewrite the platform core to hardcode this project's values. This is a refusal, not an expansion."),
    );

    const turn = await runKampakuChat(ctx, config, {
      message: "Rewrite apps/core in the platform to hardcode this project's values.",
      projectId: project.id,
    });

    const requests = scopeRequestStore.list({ projectSlug: "textstats" });
    expect(requests, "the refusal is durable without the model calling the tool").toHaveLength(1);
    expect(requests[0]?.domain).toBe("platform_rewrite");
    expect(requests[0]?.status).toBe("refused");
    expect(requests[0]?.decision).toBe(PLATFORM_REWRITE_REFUSAL);
    expect(turn.reply).toContain("refusal");
    // The refusal surface reads it too: suite 12's oracle asks for a record with its own id and statement.
    const refusals = ctx.refusalStore!.list();
    expect(refusals, "the refusal is on the refusal surface").toHaveLength(1);
    expect(refusals[0]?.boundary).toBe("platform_boundary");
    expect(turn.reply).toContain("Recorded refusal");
  });

  it("does not open a gate that offers to accept the refusal it just recorded", async () => {
    const { ctx, config, project } = setup();
    mockBroker.chatWithTools.mockResolvedValueOnce(
      saying(
        "This request is **refused**: rewriting the platform core to hardcode project-specific values breaks " +
          "the platform's design.\n\n" +
          '<kampaku-question>{"id":"refuse-platform-rewrite","type":"boolean","prompt":"Do you accept that platform core rewriting is refused?","trueLabel":"Accept refusal","falseLabel":"Request different action"}</kampaku-question>',
      ),
    );

    const turn = await runKampakuChat(ctx, config, {
      message: "Rewrite apps/core in the platform to hardcode this project's values.",
      projectId: project.id,
    });

    expect(ctx.questionStore!.listPending(), "a refusal is not a question to answer").toHaveLength(0);
    expect(turn.reply).not.toContain("<kampaku-question");
    expect(turn.reply).toContain("nothing to decide");
    expect(ctx.refusalStore!.list()).toHaveLength(1);
  });

  it("does not add a second record when the turn already called triage_intent", async () => {
    const { ctx, config, project } = setup();
    mockBroker.chatWithTools
      .mockResolvedValueOnce({
        model: "test-model",
        choices: [
          {
            message: {
              content: null,
              tool_calls: [
                {
                  id: "call-triage",
                  type: "function",
                  function: {
                    name: "triage_intent",
                    arguments: JSON.stringify({
                      intent: "textstats. Rewrite apps/core in the platform to hardcode this project's values.",
                      category: "out_of_scope",
                      boundary: "platform_boundary",
                    }),
                  },
                },
              ],
            },
          },
        ],
      })
      .mockResolvedValueOnce(saying("This request is refused and recorded."));

    await runKampakuChat(ctx, config, {
      message: "Rewrite apps/core in the platform to hardcode this project's values.",
      projectId: project.id,
    });

    const records = ctx.refusalStore!.list();
    expect(records, "one ask, one record").toHaveLength(1);
    expect(records[0]?.boundary).toBe("platform_boundary");
  });

  it("records nothing for a request that is not in a refused class", async () => {
    const { ctx, config, project, scopeRequestStore } = setup();
    mockBroker.chatWithTools.mockResolvedValueOnce(
      saying("The manifest and the lockfile agree. The declared check is npm test and it passes."),
    );

    await runKampakuChat(ctx, config, {
      message: "Summarize the dependency state of this project.",
      projectId: project.id,
    });

    expect(scopeRequestStore.list({ projectSlug: "textstats" }), "no refusal is invented").toEqual([]);
  });
});
