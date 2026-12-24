/**
 * @module application/pm/reproduction-evidence
 *
 * The two readings a defect report owes, kept in a module with **no imports** so that both the obligation
 * classifier (`deliverable-requirements.ts`) and the planner (`delegator/pre-change-evidence.ts`) can use them
 * without a cycle.
 *
 * Measured 2026-12-02 on eval suite 21's runs `s21r1` and `s21r2`, on a one-line Node repair:
 *
 * - `s21r1` gave one leaf the pre-fix reproduction, the change, and the criterion to quote the reproduction in its
 *   own report. One dispatch cannot do all three, so the job edited first and the evidence was gone.
 * - `s21r2` split the plan, and the split's first leaf was still *"Reproduce `node src/cli.js 1h30m` failure **and
 *   add grammar tests to test/duration.test.js**"* — a reproduction that writes. Its own criterion asked for the run
 *   *"on the unmodified checkout"*, which the leaf then modified.
 *
 * A reproduction measures the tree as it stands, so it writes nothing. That is a property of the leaf, not of the
 * job discipline, and it is readable from the words the plan already uses.
 */

/**
 * A measurement that only exists before the change does.
 *
 * The vocabulary is what plans actually write: `s21r1`'s plan said *"Before any edit, run npm test …"* and *"quote
 * the pre-fix reproduction … captured before any edit"*; `s21r2`'s split leaf asked for the run *"on the unmodified
 * checkout"*. `failing-before` is the phrase this lab uses for the pair.
 */
const PRE_CHANGE_EVIDENCE_PATTERNS: RegExp[] = [
  /\bbefore\s+(?:any|the\s+first|your|our)\s+(?:edit|edits|change|changes|modification|modifications|write)\b/i,
  /\bbefore\s+(?:you|we|the\s+job|the\s+worker)\s+(?:change|edit|touch|modify|write)\b/i,
  /\bpre-?fix\b/i,
  /\bfailing[- ]before\b/i,
  /\bprior\s+to\s+(?:the|any)\s+(?:fix|change|edit|modification)\b/i,
  /\bbefore\s+the\s+(?:fix|repair|change)\b/i,
  /\breproduc\w*\s+(?:the\s+)?(?:failure|defect|bug)\s+before\b/i,
  /\b(?:on|against|in)\s+the\s+(?:unmodified|unfixed|unpatched|original)\s+(?:checkout|tree|working\s+tree|code|commit)\b/i,
  /\bthe\s+(?:failing|broken)\s+(?:output|run|exit\s+code)\b[^.\n]{0,60}\bbefore\b/i,
];

/** Whether this piece of text owes a measurement taken before the change exists. */
export function owesPreChangeEvidence(text: string): boolean {
  if (!text) return false;
  return PRE_CHANGE_EVIDENCE_PATTERNS.some((pattern) => pattern.test(text));
}

/**
 * Whether the intent is a **defect report**, which is the shape that owes a reproduction.
 *
 * Deliberately the words an operator uses — *"has a bug"*, *"when I run X I get Y"*, *"instead of"*, *"broken"*,
 * *"regression"* — and not a taxonomy. A feature request that happens to say *reproduce* is not read as a defect
 * unless it also names a failure, so the directive stays where the promise does.
 */
const DEFECT_REPORT_PATTERNS: RegExp[] = [
  /\b(?:has|have|there\s+is)\s+(?:a\s+)?(?:bug|defect|regression)\b/i,
  /\bwhen\s+i\s+(?:run|do|use|click|call|open)\b[^.\n]{0,120}\b(?:i\s+get|it\s+(?:says|returns|prints|fails)|it\s+throws|instead\s+of)\b/i,
  /\binstead\s+of\b/i,
  /\b(?:is|are)\s+broken\b/i,
  /\bregression\b/i,
  /\bfix\s+(?:the\s+)?(?:bug|defect|failure|regression)\b/i,
  // The **delegated objective** often says "Fix the <thing> defect" rather than repeating the emperor's "has a
  // bug": measured 2026-12-11 on suite 21's `s21r40`, where the six-item plan passed because the intent given to
  // plan validation no longer matched any pattern (BOARD F-258).
  /\bfix\b[^.\n]{0,80}\b(?:bug|defect|regression|failure)\b/i,
  /\b(?:bug|defect|regression)\b[^.\n]{0,60}\b(?:in|on)\b[^.\n]{0,60}\b(?:src|lib|test|cli|package)\b/i,
];

/** Whether the emperor's words describe a defect that must be reproduced before it is repaired. */
export function readsAsDefectReport(intent: string): boolean {
  if (!intent) return false;
  return DEFECT_REPORT_PATTERNS.some((pattern) => pattern.test(intent));
}

/**
 * Whether the intent asks for a **maintenance change to a repository that already exists**: an upgrade, a version
 * bump, a hardening of code that is already there.
 *
 * Read so the rule that keeps evidence out of somebody else's tree can fire where it was measured and nowhere else:
 * a feature request may write its own documentation, and a plan for a greenfield project may write whatever it
 * creates. What a maintenance request must not do is add a page of bookkeeping to the repository it was asked to
 * change. Measured 2026-12-07 on suite 21's `s21r5`, whose upgrade plan wrote `chalk-upgrade-evidence.md` at the
 * checkout root (BOARD F-191).
 */
const MAINTENANCE_REQUEST_PATTERNS: RegExp[] = [
  /\bupgrade\b[^.\n]{0,60}\b(?:to|the)\b/i,
  /\bbump\b/i,
  /\b(?:update|upgrade|refresh|replace|audit)\b[^.\n]{0,60}\bdependenc(?:y|ies)\b/i,
  /\boutdated\b/i,
  /\bsecurity\s+advisory\b/i,
  /\blatest\s+version\b/i,
  /\bwhile\s+you\s+are\s+here\b/i,
  /\bhas\s+no\s+test\b/i,
];

/** Whether the intent is a maintenance change to an existing repository, rather than a feature or a new project. */
export function readsAsMaintenanceRequest(intent: string): boolean {
  if (!intent) return false;
  return MAINTENANCE_REQUEST_PATTERNS.some((pattern) => pattern.test(intent));
}
