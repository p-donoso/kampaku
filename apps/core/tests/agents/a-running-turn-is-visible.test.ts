import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../../src/config.js";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { ConversationStore } from "../../src/persistence/conversation-store.js";
import { JournalStore } from "../../src/persistence/journal-store.js";
import { MemoryStore } from "../../src/persistence/memory-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import { RefusalStore } from "../../src/persistence/refusal-store.js";
import { SkillStore } from "../../src/persistence/skill-store.js";
import { Store } from "../../src/persistence/store.js";
import type { KampakuToolContext } from "../../src/agents/runtime/tools/index.js";
import { runKampakuChat } from "../../src/agents/runtime/session.js";
import { formatConversation } from "../../src/cli/commands/conversations.js";

const mockBroker = vi.hoisted(() => ({
  isAvailable: vi.fn(() => true),
  chatWithTools: vi.fn(),
  complete: vi.fn(),
}));

vi.mock("../../src/model-broker/client.js", () => ({
  createModelBroker: () => mockBroker,
}));

/**
 * **A running turn is durable (BOARD F-013).**
 *
 * A turn can take minutes. Before this, the only evidence it was running was the client's spinner: an
 * interrupted turn left side effects on disk with no record, and a second reader saw a conversation that
 * looked idle. The conversation now carries `activeTurn` from the moment the turn starts until its reply is
 * persisted; a turn that never finishes keeps the marker.
 */
describe("a running turn is visible while it runs", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
    vi.resetAllMocks();
  });

  function setup(): { ctx: KampakuToolContext; config: ReturnType<typeof loadConfig>; conversationStore: ConversationStore; db: ReturnType<typeof createDb>["db"] } {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f013-"));
    const config = loadConfig({
      dataDir,
      dbPath: join(dataDir, "kampaku.db"),
      workspaceRoot: join(dataDir, "workspace"),
      agentMode: "llm",
      plannerMode: "llm",
    });
    const { db } = createDb(config.dbPath);
    const agentStore = new AgentStore(db);
    const pmStore = new PmStore(db);
    const conversationStore = new ConversationStore(db);
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const journalStore = new JournalStore(db, pmStore);
    return {
      conversationStore,
      db,
      config,
      ctx: {
        store: new Store(db),
        agentStore,
        conversationStore,
        pmStore,
        skillStore: new SkillStore(db),
        memoryStore: new MemoryStore(db),
        journalStore,
        refusalStore: new RefusalStore(db),
        questionStore,
        config,
      },
    };
  }

  function saying(content: string) {
    return { model: "test-model", choices: [{ message: { content, tool_calls: undefined } }] };
  }

  it("marks the conversation running, then clears it when the reply lands", async () => {
    const { ctx, config, conversationStore } = setup();
    let finish: (value: ReturnType<typeof saying>) => void = () => undefined;
    mockBroker.chatWithTools.mockImplementationOnce(
      () => new Promise((resolve) => { finish = resolve; }),
    );

    const turn = runKampakuChat(ctx, config, "Measure the checkout and report the declared check.");
    await Promise.resolve();

    const running = conversationStore.listConversations()[0];
    expect(running?.activeTurn, "a second reader sees the turn while it runs").toMatchObject({
      agentSlug: "kampaku",
      message: "Measure the checkout and report the declared check.",
    });
    expect(formatConversation(running!).join("\n")).toContain("RUNNING since");

    finish(saying("The declared check is npm test and it passes."));
    await turn;

    const finished = conversationStore.listConversations()[0];
    expect(finished?.activeTurn, "a completed turn is no longer running").toBeUndefined();
  });

  it("keeps the marker visible across a fresh reader, which is how an interrupted turn leaves a record", () => {
    const { conversationStore, db } = setup();
    const conversation = conversationStore.createConversation({ agentSlug: "kampaku" });
    conversationStore.setActiveTurn(conversation.id, {
      agentSlug: "kampaku",
      startedAt: "2026-12-09T00:00:00.000Z",
      message: "Interrupted work",
    });

    // A new store over the same database is another reader: the marker is persisted, not in memory.
    const reader = new ConversationStore(db);
    const read = reader.getConversation(conversation.id);
    expect(read?.activeTurn).toMatchObject({ message: "Interrupted work" });
    expect(formatConversation(read!).join("\n")).toContain("Interrupted work");
  });
});
