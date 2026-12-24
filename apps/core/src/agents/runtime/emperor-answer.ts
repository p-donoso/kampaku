import type { KampakuToolContext } from "./tools/index.js";

/**
 * Answers a pending question the front office itself asked the emperor when the new user message clearly
 * picks one of its offered choices.
 *
 * Measured 2026-12-22 on suite 25 `s25r55`: beat 2 opened a single-choice question *"Which language/stack
 * should the service and CLI use?"* with an option starting `Go (...)`. Beat 3's message began *"Use Go 1.23
 * with only the standard library…"*; the model created the project, published the design decisions and applied
 * an 8-item plan **without calling `answer_question`**, so the stack gate stayed `pending`. Beat 4 showed the
 * plan and still left it pending, and the project execution gate would close on that question in beat 5.
 * The operator answered in chat; the product may not leave its own gate open because a model forgot the call.
 *
 * Narrow by construction: only questions asked by and addressed to the root seat (the emperor's pending
 * questions), and only a `single_choice`/`multiple_choice` option or `boolean` label the message names. A
 * free-form message never answers a question, and a lead's question still requires its own recipient's answer.
 */
function questionPayload(questionMarkup: string): Record<string, unknown> | undefined {
  const match = questionMarkup.match(/<kampaku-question>\s*([\s\S]*?)\s*<\/kampaku-question>/i);
  if (!match) return undefined;
  for (const candidate of [match[1]!, match[1]!.replace(/\\"/g, '"')]) {
    try {
      const parsed: unknown = JSON.parse(candidate);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      // try the next spelling
    }
  }
  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function mentionsOption(message: string, option: string): boolean {
  const key = option.split(/[（(]/)[0]!.trim();
  if (key.length < 2) return false;
  if (new RegExp(`\\b${escapeRegExp(key)}\\b`, "i").test(message)) return true;
  return key.length >= 4 && message.toLowerCase().includes(key.toLowerCase());
}

/** The answer the new message plainly gives to this question markup, or `undefined` when it gives none. */
export function answerFromMessageForQuestion(questionMarkup: string, message: string): string | undefined {
  const payload = questionPayload(questionMarkup);
  if (!payload) return undefined;
  const type = typeof payload.type === "string" ? payload.type : "";
  if (type === "text" && /\bstack or language\b/i.test(String(payload.prompt ?? ""))) {
    const named = message.match(/\b(?:choose|use|selected|decided on)\s+(?:[^.\n]{0,60}?\band\s+)?(Go|Python|Rust|JavaScript|TypeScript|Java|Ruby|C#)(?=[\s.,;:]|$)/i);
    if (named) return named[1];
  }
  if (type === "single_choice" || type === "multiple_choice") {
    const options = Array.isArray(payload.options)
      ? payload.options.filter((option): option is string => typeof option === "string")
      : [];
    const matched = options.filter((option) => mentionsOption(message, option));
    if (matched.length === 0) return undefined;
    return type === "multiple_choice" ? matched.join(", ") : matched[0];
  }
  if (type === "boolean") {
    const trueLabel = typeof payload.trueLabel === "string" && payload.trueLabel.trim() ? payload.trueLabel : "Yes";
    const falseLabel = typeof payload.falseLabel === "string" && payload.falseLabel.trim() ? payload.falseLabel : "No";
    if (new RegExp(`\\b${escapeRegExp(falseLabel)}\\b`, "i").test(message)) return falseLabel;
    if (new RegExp(`\\b${escapeRegExp(trueLabel)}\\b`, "i").test(message)) return trueLabel;
  }
  return undefined;
}

/** Applies message answers to the emperor's own pending gates; returns the ids answered. */
export function autoAnswerPendingQuestionsFromMessage(ctx: KampakuToolContext, message: string): string[] {
  if (!ctx.questionStore) return [];
  const kampakuId = ctx.agentStore.getKampakuAgent().id;
  const answered: string[] = [];
  for (const question of ctx.questionStore.listPending()) {
    if (question.askedByAgentId !== kampakuId || question.recipientAgentId !== kampakuId) continue;
    const answer = answerFromMessageForQuestion(question.question, message);
    if (!answer) continue;
    ctx.questionStore.answer(question.id, answer, kampakuId);
    answered.push(question.id);
  }
  return answered;
}
