import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createDb } from "../../src/persistence/db.js";
import { AgentStore, KAMPAKU_AGENT_ID } from "../../src/persistence/agent-store.js";
import { PmStore } from "../../src/persistence/pm-store.js";
import { QuestionStore } from "../../src/persistence/question-store.js";
import {
  executeAskSuperior,
  isSelfBlockingUnblockQuestion,
} from "../../src/agents/runtime/tools/ask-superior.js";
import type { KampakuToolContext } from "../../src/agents/runtime/tools/index.js";

/**
 * **A question asking to unblock a question-closed gate is another gate.** Measured 2026-12-22 on suite 25
 * `s25r54` beat 5 (F-327): a pending manual-evidence question closed the execution gate; the lead called
 * `ask_superior` twice asking the emperor to "Unblock the execution gate", adding two more pending questions
 * and looping until the 96-call session limit. The gate is cleared by answering the existing question.
 */
describe("a self-blocking unblock question is refused", () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  it("recognises both observed phrasings and leaves ordinary questions alone", () => {
    expect(isSelfBlockingUnblockQuestion("Unblock the execution gate for the first vertical slice tasks")).toBe(true);
    expect(isSelfBlockingUnblockQuestion("Unblock execution gate for first vertical slice")).toBe(true);
    expect(isSelfBlockingUnblockQuestion("Which storage engine should the service use?")).toBe(false);
  });

  it("refuses to open another question while a pending question already closes the project gate", () => {
    dir = mkdtempSync(join(tmpdir(), "kampaku-self-blocking-"));
    const { db } = createDb(join(dir, "test.db"));
    const agents = new AgentStore(db);
    const pm = new PmStore(db);
    const questions = new QuestionStore(db, agents, pm);
    const lead = agents.createSubAgent({
      slug: "demo-lead",
      name: "Demo Lead",
      parentId: KAMPAKU_AGENT_ID,
      responsibilities: "Lead",
      systemPrompt: "Lead",
    });
    const ctx = { questionStore: questions, pmStore: pm } as unknown as KampakuToolContext;

    questions.askEmperor({
      askedByAgentId: "kampaku",
      question: '<kampaku-question>{"id":"existing","type":"boolean","prompt":"Accept criterion?"}</kampaku-question>',
      questionId: "existing",
      projectId: "project-1",
    });
    expect(questions.countPendingByProject().get("project-1")).toBe(1);

    expect(() =>
      executeAskSuperior(ctx, {
        agent_slug: lead.slug,
        question: "Unblock the execution gate for the first vertical slice tasks",
        project_id: "project-1",
      }),
    ).toThrow(/already has 1 pending question/);
    expect(questions.countPendingByProject().get("project-1")).toBe(1);

    // A real decision is still allowed: the guard is about re-asking the gate, not about questions.
    const real = executeAskSuperior(ctx, {
      agent_slug: lead.slug,
      question: "Which port should the CLI default to?",
      project_id: "project-1",
    });
    expect(real.id).toBeTruthy();
    expect(questions.countPendingByProject().get("project-1")).toBe(2);
  });
});
