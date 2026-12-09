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

const mockBroker = vi.hoisted(() => ({
  isAvailable: vi.fn(() => true),
  chatWithTools: vi.fn(),
  complete: vi.fn(),
}));

vi.mock("../../src/model-broker/client.js", () => ({
  createModelBroker: () => mockBroker,
}));

/**
 * **A question block that fails to parse is a defect in the reply, not a decision to discard (BOARD F-208).**
 *
 * Measured 2026-12-09 on suite 21's `s21r12`, beat 3. The front-office reply carried
 * `<kampaku-question>{"id":"…","options":[…]}</kampaku-question>` with unquoted keys. `GET /api/v1/questions`
 * was empty, execution state reported no gate, and the decision had no home anywhere. The reply said so
 * itself, and only that made it a finding instead of a silent stall.
 *
 * The runtime now re-asks for the block once, inside the same turn, and records the invalid block verbatim.
 * A second malformed answer is refused as before, with the notice that says no gate was stored.
 */
describe("a question block that cannot be stored", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
    vi.resetAllMocks();
  });

  function chatSetup(): { ctx: KampakuToolContext; config: ReturnType<typeof loadConfig> } {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f208-"));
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
    const questionStore = new QuestionStore(db, agentStore, pmStore);
    const journalStore = new JournalStore(db, pmStore);
    questionStore.setJournalStore(journalStore);
    return {
      config,
      ctx: {
        store: new Store(db),
        agentStore,
        conversationStore: new ConversationStore(db),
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

  /** The block `s21r12` actually carried: `options` unquoted, so `JSON.parse` throws. */
  const INVALID_BLOCK =
    '<kampaku-question>{"id":"expand-upgrade","type":"single_choice","prompt":"Which way should the chalk upgrade go?",options:["Upgrade and convert to ESM","Stay on 4.1.2"]}</kampaku-question>';

  const VALID_BLOCK =
    '<kampaku-question>{"id":"expand-upgrade","type":"single_choice","prompt":"Which way should the chalk upgrade go?","options":["Upgrade and convert to ESM","Stay on 4.1.2"],"required":true}</kampaku-question>';

  function saying(content: string) {
    return { model: "test-model", choices: [{ message: { content, tool_calls: undefined } }] };
  }

  it("re-asks once, stores the repaired gate, and records the invalid block verbatim", async () => {
    const { ctx, config } = chatSetup();
    mockBroker.chatWithTools
      .mockResolvedValueOnce(saying(`Here is the decision.\n\n${INVALID_BLOCK}`))
      .mockResolvedValueOnce(saying(`Here is the decision.\n\n${VALID_BLOCK}`));

    const turn = await runKampakuChat(ctx, config, "Upgrade chalk in the project and tell me what changed.");

    expect(mockBroker.chatWithTools, "one model call plus one repair").toHaveBeenCalledTimes(2);
    const repairContext = (mockBroker.chatWithTools.mock.calls[1]?.[0] ?? [])
      .map((message: { content: string }) => message.content)
      .join("\n");
    expect(repairContext, "the repair shows the model its own invalid block").toContain(INVALID_BLOCK);

    const pending = (ctx.questionStore as QuestionStore).listPending();
    expect(pending, "the repaired question is durable and answerable").toHaveLength(1);
    expect(pending[0]?.question).toContain("Which way should the chalk upgrade go?");
    expect(turn.reply).toContain("<kampaku-question>");

    const recorded = ctx.memoryStore.list({ agentId: ctx.agentStore.getKampakuAgent().id, kind: "log" });
    const unreadable = recorded.find((memory) => memory.title === "A question block could not be stored");
    expect(unreadable, "the invalid block is recorded, not lost with the reply").toBeTruthy();
    expect(unreadable?.body).toContain(INVALID_BLOCK);
  });

  it("refuses a second malformed answer and says that no gate was stored", async () => {
    const { ctx, config } = chatSetup();
    mockBroker.chatWithTools
      .mockResolvedValueOnce(saying(`Here is the decision.\n\n${INVALID_BLOCK}`))
      .mockResolvedValueOnce(saying(`Still asking.\n\n${INVALID_BLOCK}`));

    const turn = await runKampakuChat(ctx, config, "Upgrade chalk in the project and tell me what changed.");

    expect(mockBroker.chatWithTools, "exactly one repair attempt").toHaveBeenCalledTimes(2);
    expect((ctx.questionStore as QuestionStore).listPending(), "no surface holds a gate").toHaveLength(0);
    expect(turn.reply).not.toContain(INVALID_BLOCK);
    expect(turn.reply).toContain("no gate was opened");
  });
});
