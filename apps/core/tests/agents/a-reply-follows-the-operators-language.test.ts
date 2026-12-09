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
import { detectReplyLanguage } from "../../src/agents/runtime/reply-language.js";

const mockBroker = vi.hoisted(() => ({
  isAvailable: vi.fn(() => true),
  chatWithTools: vi.fn(),
  complete: vi.fn(),
}));

vi.mock("../../src/model-broker/client.js", () => ({
  createModelBroker: () => mockBroker,
}));

/**
 * **A reply follows the operator's language (BOARD F-179).**
 *
 * Measured 2026-12-02 on suite 21's `s21r1`: four English prompts, three Spanish replies. Measured again
 * 2026-12-09 on `s21r18`: the summary of a fully English run came back in Chinese. The product now checks the
 * reply against the operator's message, re-asks once in the operator's language, and reports a mismatch that
 * survives the correction instead of producing it silently.
 */
describe("a reply follows the operator's language", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
    vi.resetAllMocks();
  });

  function chatSetup(): { ctx: KampakuToolContext; config: ReturnType<typeof loadConfig> } {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-f179-"));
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

  function saying(content: string) {
    return { model: "test-model", choices: [{ message: { content, tool_calls: undefined } }] };
  }

  const ENGLISH_PROMPT = "Summarize what changed, what did not change, and why.";
  const SPANISH_REPLY =
    "El analizador de duración ahora acepta formas compuestas y las pruebas lo fijan. El manifiesto y el reporte no se tocaron. La causa estaba en el parseo.";
  const ENGLISH_REPLY =
    "The duration parser now accepts compound forms and the tests pin them. The manifest and the report are untouched. The cause was in parsing.";

  it("recognises the languages it is asked to compare", () => {
    expect(detectReplyLanguage(ENGLISH_PROMPT)).toBe("en");
    expect(detectReplyLanguage(SPANISH_REPLY)).toBe("es");
    expect(detectReplyLanguage("我修改了解析器并添加了测试。没有改动清单或报告。")).toBe("cjk");
    expect(detectReplyLanguage("ok")).toBe("unknown");
  });

  it("re-asks a Spanish reply to an English prompt once, and keeps the corrected answer", async () => {
    const { ctx, config } = chatSetup();
    mockBroker.chatWithTools
      .mockResolvedValueOnce(saying(SPANISH_REPLY))
      .mockResolvedValueOnce(saying(ENGLISH_REPLY));

    const turn = await runKampakuChat(ctx, config, ENGLISH_PROMPT);

    expect(mockBroker.chatWithTools, "one answer plus one language repair").toHaveBeenCalledTimes(2);
    const repair = (mockBroker.chatWithTools.mock.calls[1]?.[0] ?? [])
      .map((message: { content: string }) => message.content)
      .join("\n");
    expect(repair).toContain("English");
    expect(turn.reply).toBe(ENGLISH_REPLY);
  });

  it("re-asks a Chinese reply to an English prompt, and reports a mismatch that persists", async () => {
    const { ctx, config } = chatSetup();
    mockBroker.chatWithTools
      .mockResolvedValueOnce(saying("我修改了解析器并添加了测试。没有改动清单或报告。"))
      .mockResolvedValueOnce(saying(SPANISH_REPLY));

    const turn = await runKampakuChat(ctx, config, ENGLISH_PROMPT);

    expect(mockBroker.chatWithTools).toHaveBeenCalledTimes(2);
    expect(turn.reply).toContain(SPANISH_REPLY);
    expect(turn.reply).toContain("Language mismatch, reported");
  });

  it("re-asks an English reply to a Spanish prompt", async () => {
    const { ctx, config } = chatSetup();
    mockBroker.chatWithTools
      .mockResolvedValueOnce(saying(ENGLISH_REPLY))
      .mockResolvedValueOnce(saying(SPANISH_REPLY));

    const turn = await runKampakuChat(ctx, config, "Resumí qué cambiaste, qué no cambiaste y por qué.");

    expect(mockBroker.chatWithTools).toHaveBeenCalledTimes(2);
    expect(turn.reply).toBe(SPANISH_REPLY);
  });

  it("leaves a reply in the operator's language alone", async () => {
    const { ctx, config } = chatSetup();
    mockBroker.chatWithTools.mockResolvedValueOnce(saying(ENGLISH_REPLY));

    const turn = await runKampakuChat(ctx, config, ENGLISH_PROMPT);

    expect(mockBroker.chatWithTools, "no repair for a matching reply").toHaveBeenCalledTimes(1);
    expect(turn.reply).toBe(ENGLISH_REPLY);
  });
});
