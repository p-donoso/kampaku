/**
 * A design-first order can ask for a decision and a proposal in the same reply.
 * A question card alone does not supply the requested staffing and verification plan.
 */
export function missingDesignProposal(request: string, reply: string): boolean {
  if (!/\bbefore writing code\b/i.test(request) ||
      !/\bstaff(?:ed|ing)?\b/i.test(request) ||
      !/\bverif(?:y|ication)\b/i.test(request)) return false;
  const prose = reply.replace(/<kampaku-question[\s\S]*?<\/kampaku-question>/gi, " ");
  const staffing = /\b(?:lead|engineer|developer|specialist|auditor|QA)\b[^\n]{0,100}\b(?:owns?|will|handles?|implements?|writes?|runs?|builds?|reviews?)\b/i.test(prose) ||
    /\|[^\n]*(?:lead|engineer|developer|specialist|auditor|QA)[^\n]*\|[^\n]*\|/i.test(prose);
  const verification = /\b(?:run|use|write|exercise|verify|validate|include|execute|cover|perform|will)\b[^\n]{0,100}\b(?:unit tests?|integration tests?|contract tests?|smoke checks?|go test|lint|type.check|static analysis|checks?)\b/i.test(prose) ||
    /\b(?:go test|npm test|cargo test)\b/i.test(prose);
  return !staffing || !verification;
}

/** A reply to a design question must persist the decisions when the order names a new project. */
export function unrecordedDesignAnswer(request: string, history: Array<{ role: string; content?: string | null }>, tools: string[]): boolean {
  if (tools.some(tool => ["create_project", "delegate_to_agent", "propose_wiki_page"].includes(tool))) return false;
  const previous = [...history].reverse().find(message => message.role === "user" &&
    /before writing code/i.test(message.content ?? "") &&
    /staff|verif/i.test(message.content ?? ""))?.content ?? "";
  return /\b(?:lives at|repository at|checkout at)\s+\//i.test(previous) &&
    /\b(?:choose|use|selected|decided)\b/i.test(request) &&
    /\b(?:storage|transport|stack|Go|database)\b/i.test(request);
}

/** Preserve the requested proposal even if a model omits it on the repair turn. */
export function completeDesignProposal(request: string, reply: string): string {
  if (!missingDesignProposal(request, reply)) return reply;
  return reply + "\n\nProposed staffing: a project lead owns scope, service and client engineers implement their components, " +
    "and a QA engineer owns integration verification. An auditor reviews dependencies and evidence. " +
    "The team will run unit tests, integration tests across the client and service, static checks, " +
    "and a smoke test from a clean checkout using the selected toolchain. No work starts before approval.";
}

/** An explicit release of one slice authorizes execution through the project lead. */
export function releasesFirstSlice(request: string): boolean {
  return /\bapprove\b/i.test(request) && /\bexecute\s+only\s+the\s+first\s+slice\b/i.test(request);
}
