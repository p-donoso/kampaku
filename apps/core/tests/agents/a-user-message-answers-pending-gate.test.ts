import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore } from "../../src/persistence/agent-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import {
  answerFromMessageForQuestion,
  autoAnswerPendingQuestionsFromMessage,
} from "../../src/agents/runtime/emperor-answer.js";
import type { KampakuToolContext } from "../../src/agents/runtime/tools/index.js";

/**
 * Measured 2026-12-22 on suite 25 `s25r55`: the stack question opened in beat 2 stayed pending after beat 3's
 * message answered it ("Use Go 1.23 with only the standard library…"), because the model did not call
 * `answer_question`; beat 4 still showed it pending and the execution gate would close in beat 5 (F-328).
 */
describe("the emperor's chat message answers the emperor's own pending gate", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function setup() {
    dir = mkdtempSync(join(tmpdir(), "kampaku-emperor-answer-"));
    const { db } = createDb(join(dir, "test.db"));
    const agents = new AgentStore(db);
    const pm = new PmStore(db);
    const questions = new QuestionStore(db, agents, pm);
    const ctx = { questionStore: questions, agentStore: agents, pmStore: pm } as unknown as KampakuToolContext;
    return { ctx, questions };
  }

  it("records an offered single-choice option named by the user's message", () => {
    const { ctx, questions } = setup();
    questions.askEmperor({
      askedByAgentId: "kampaku",
      question:
        '<kampaku-question>{"id": "stack", "type": "single_choice", "prompt": "Which stack?", ' +
        '"options": ["Go (single binary)", "Python", "Rust"], "required": true}</kampaku-question>',
      questionId: "stack",
      projectId: "project-1",
    });

    expect(autoAnswerPendingQuestionsFromMessage(ctx, "Use Go 1.23 with only the standard library.")).toHaveLength(1);
    expect(questions.listPending()).toHaveLength(0);
    const record = questions.list("answered")[0];
    expect(record?.status).toBe("answered");
    expect(record?.answer).toBe("Go (single binary)");

    // A follow-up message that does not answer anything leaves no gate falsely cleared.
    expect(autoAnswerPendingQuestionsFromMessage(ctx, "Thanks.")).toEqual([]);
  });

  it("does not answer a question the message does not decide, and leaves lead questions alone", () => {
    const { ctx, questions } = setup();
    questions.askEmperor({
      askedByAgentId: "kampaku",
      question:
        '<kampaku-question>{"id": "storage", "type": "boolean", "prompt": "Keep local storage? ", ' +
        '"trueLabel": "Yes", "falseLabel": "No"}</kampaku-question>',
      questionId: "storage",
      projectId: "project-1",
    });
    expect(autoAnswerPendingQuestionsFromMessage(ctx, "Create the project and the seed.")).toEqual([]);
    expect(questions.listPending()).toHaveLength(1);
    expect(answerFromMessageForQuestion(
      '<kampaku-question>{"id":"x","type":"boolean","prompt":"Continue?","trueLabel":"Yes","falseLabel":"No"}</kampaku-question>',
      "No, keep blocked.",
    )).toBe("No");
  });
});

it("records an explicitly chosen stack in a text question", () => {
  const question = '<kampaku-question>{"id":"stack","type":"text","prompt":"What stack or language should this project use?"}</kampaku-question>';
  expect(answerFromMessageForQuestion(question, "Choose HTTP/REST with JSON and Go.")).toBe("Go");
  expect(answerFromMessageForQuestion(question, "Show me the plan.")).toBeUndefined();
});
