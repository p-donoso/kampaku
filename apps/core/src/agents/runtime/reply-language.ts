/**
 * @module agents/runtime/reply-language
 *
 * Whether a reply is in the language the operator wrote in.
 *
 * The product's contract is that a conversational reply follows the operator's language. Measured 2026-12-02 on
 * suite 21's `s21r1` (BOARD F-179): four English prompts, three Spanish replies. Measured again 2026-12-09 on
 * `s21r18`: the summary of a fully English run came back in Chinese. The planner prompt's *"All text must be in
 * English"* governs **persisted** artifacts, not the reply, and nothing checked the reply at all.
 *
 * The reading is deliberately small and conservative: a language is recognised only when there is positive
 * evidence for it (two or more of its own function words, or a substantial CJK run), and a reply with no such
 * evidence is `"unknown"` and never corrected. A false positive here costs one re-ask; a false negative leaves
 * the defect exactly as measured.
 */

export type ReplyLanguage = "en" | "es" | "cjk" | "unknown";

const ENGLISH_FUNCTION_WORDS = new Set([
  "the", "be", "to", "of", "and", "a", "in", "that", "have", "it", "for", "not", "on", "with", "as",
  "you", "do", "at", "this", "but", "by", "from", "they", "we", "or", "an", "will", "my", "one", "all",
  "would", "there", "their", "what", "so", "if", "about", "which", "go", "me", "is", "are", "was", "were",
]);

const SPANISH_FUNCTION_WORDS = new Set([
  "el", "la", "los", "las", "de", "que", "y", "en", "un", "una", "es", "no", "con", "para", "por",
  "se", "del", "al", "lo", "como", "más", "pero", "sus", "le", "ya", "o", "este", "sí", "porque",
  "esta", "entre", "cuando", "muy", "sin", "sobre", "también", "me", "hasta", "hay", "donde", "quien",
  "desde", "todo", "nos", "durante", "todos", "uno", "les", "ni", "contra", "otros", "ese", "eso",
  "ellos", "esto", "yo", "otro", "otra", "él", "esa", "estos", "mucho", "nada", "cual", "ella",
  "estar", "estas", "algo", "nosotros", "son", "fue", "ser", "tiene", "hacer", "puede",
]);

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af]/gu;

function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s'-]+/gu, " ")
    .split(/\s+/)
    .filter(Boolean);
}

/** The language of a block of text, or `"unknown"` when there is not enough evidence to judge. */
export function detectReplyLanguage(text: string): ReplyLanguage {
  const trimmed = text.trim();
  if (!trimmed) return "unknown";
  const cjkCount = [...trimmed.matchAll(CJK)].length;
  if (cjkCount >= 6 && cjkCount / Math.max(1, trimmed.length) >= 0.15) return "cjk";

  const tokens = words(trimmed);
  if (tokens.length < 4) return "unknown";
  let english = 0;
  let spanish = 0;
  for (const token of tokens) {
    if (ENGLISH_FUNCTION_WORDS.has(token)) english += 1;
    if (SPANISH_FUNCTION_WORDS.has(token)) spanish += 1;
  }
  // Accented characters are strong evidence on their own: English prose almost never carries them.
  const accents = (trimmed.match(/[áéíóúñü¿¡]/gi) ?? []).length;
  if (spanish >= 2 && (spanish > english || accents >= 2)) return "es";
  if (english >= 2 && english > spanish) return "en";
  return "unknown";
}

export interface LanguageMismatch {
  expected: ReplyLanguage;
  actual: ReplyLanguage;
}

/**
 * The mismatch between the operator's message and the reply, when both are recognisable and differ.
 *
 * `cjk` stands for any CJK-script reply; the correction asks for the operator's language without naming a
 * locale the model might guess wrong.
 */
export function replyLanguageMismatch(operatorMessage: string, reply: string): LanguageMismatch | undefined {
  const expected = detectReplyLanguage(operatorMessage);
  const actual = detectReplyLanguage(reply);
  if (expected === "unknown" || actual === "unknown" || expected === actual) return undefined;
  return { expected, actual };
}

const LANGUAGE_NAME: Record<Exclude<ReplyLanguage, "unknown">, string> = {
  en: "English",
  es: "Spanish",
  cjk: "the language of the operator's message (CJK script)",
};

/** The one repair instruction a mismatched reply gets, in the language it must answer in. */
export function languageRepairInstruction(expected: ReplyLanguage): string {
  const name = expected === "unknown" ? "the language of my message" : LANGUAGE_NAME[expected];
  return (
    `Your previous answer was written in a different language than my message. Answer again in ${name}, ` +
    "matching my message. Keep the same content, facts and decisions; do not add or remove claims. " +
    "Return only the corrected answer."
  );
}

/**
 * The sentence appended when the repair also came back in the wrong language.
 *
 * A mismatch that could not be corrected is **reported**, not silently produced: the operator can read the
 * answer and knows the product failed the language rule.
 */
export function languageMismatchNotice(mismatch: LanguageMismatch): string {
  const expected = mismatch.expected === "unknown" ? "your message's language" : LANGUAGE_NAME[mismatch.expected];
  const actual = mismatch.actual === "unknown" ? "another language" : LANGUAGE_NAME[mismatch.actual];
  return (
    `\n\n**Language mismatch, reported.** This reply came back in ${actual} although your message was in ` +
    `${expected}; one correction was attempted and did not take. The content above is the model's answer, ` +
    "not a translation."
  );
}
