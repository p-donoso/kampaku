import {
  isContainerPlannedItem,
  sortWorkItemsForCreation,
  type PlannedProject,
  type PlannedWorkItem,
} from "./types.js";
import {
  complexityBudget,
  type PlanGranularity,
} from "./plan-granularity.js";
import { validateVerticalSlicePlan } from "./vertical-slice.js";
import { inferRequiredCheckScripts } from "../application/pm/work-item-checks.js";
import { inferReadOnlyJob } from "../application/pm/deliverable-requirements.js";
import {
  inventedEvidencePaths,
  isReproductionLeaf,
  landsAChange,
  missingReproductionFinding,
  preChangeCriteriaOf,
  preChangeEvidenceFinding,
  readsAsDefectReport,
  readsAsMaintenanceRequest,
  unrequestedEvidenceFinding,
  unrunnableInvocationFinding,
  unrunnableInvocations,
} from "./pre-change-evidence.js";

export const VERIFIABLE_AC_PATTERN =
  /\bnpm (test|run)\b|\b(file|document|artifact|dataset|image|audio|video) exists\b|\bpytest\b|\bcargo test\b|\bgo test\b|\b(run|execute|invoke)\b.{0,80}\b(check|command|script|test)\b|\b(endpoint|route|URL|API)\b.{0,100}\b(return|respond|status|behave|reachable)\b|\b(UI|screen|page|form|workflow)\b.{0,100}\b(open|render|display|navigate|submit|complete|work)\b|\b(published|exported|recorded|transcribed|plays back|persists|saved)\b|\.(ts|tsx|js|mjs|py|go|rs|md|yaml|yml|json|csv|pdf|png|jpg|jpeg|wav|mp3|mp4)\b/i;

/**
 * A file path as a plan or a criterion writes one.
 *
 * Both halves of this pattern are load-bearing, and both were measured wrong on suite 08's re-run (run
 * `s08r8`, BOARD F-086). The extension alternation was unordered and unbounded, so `package.json` parsed as
 * `package.js` — `js` is tried before `json`, won the alternation, and left `on` outside the match. The leaf
 * splitter then wrote `file exists at package.js` as a child's acceptance criterion: a criterion demanding a
 * file that nothing in the repository names. So the longer extension must be tried first (`json` before
 * `js`, `tsx` before `ts`), and the lookahead is what keeps a short extension from matching the prefix of a
 * longer one at all.
 */
const FILE_PATH_PATTERN =
  /\/?(?:[\w@.-]+\/)*[\w.-]+\.(?:tsx|mjs|cjs|jsx|json|ya?ml|css|svg|ts|js|py|go|rs|md|txt|mod|sum|sh)(?![\w])/gi;

/** Runtime/product names that look like a .js filename but are prose, not deliverables. */
const RUNTIME_NAME_PATTERN = /^(?:node|next|vue|nuxt|react|deno|bun|express|angular)\.js$/i;

/**
 * npm script names named by text, kept for the planners' own budget heuristic
 * ({@link ../delegator/work-item-complexity.ts}). The overweight rule below deliberately does **not** read
 * this list: a budget a non-Node repository cannot satisfy is not a budget, and `npm` names are not a
 * property of a work item (BOARD F-003 § the vocabulary has to be one vocabulary).
 */
const SCRIPT_PATTERNS: Array<{ pattern: RegExp; script: string }> = [
  { pattern: /\bnpm run test:e2e\b/i, script: "test:e2e" },
  { pattern: /\bnpm run build\b/i, script: "build" },
  { pattern: /\bnpm run typecheck\b/i, script: "typecheck" },
  { pattern: /\bnpm run test(?!:)/i, script: "test" },
  { pattern: /\bnpm test\b/i, script: "test" },
];

/**
 * How many distinct files a leaf may be expected to produce, and how many checks its criteria may require.
 *
 * The two budgets are the whole definition of "overweight": they are read by the plan validator that flags a
 * leaf, by the recursive planner that expands one, and by `application/pm/leaf-splitter.ts` that splits one
 * before a job starts. Three readers, one rule — two rules is how a plan passes validation and is still
 * split at execution time.
 */
export const LEAF_FILE_BUDGET_MAX = 3;
export const LEAF_CHECK_BUDGET_MAX = 2;

export interface WorkItemBudgetAssessment {
  /** Paths the item's own scope statement (title + description) names. */
  files: string[];
  /** Checks the item's acceptance criteria require, in the runner's neutral vocabulary. */
  checks: string[];
  overweight: boolean;
  /** Why it is overweight, in words a reader of the split item can act on. Empty when it is not. */
  reason: string;
}

/**
 * Paths a work item's **own scope statement** names: its title and description.
 *
 * Acceptance criteria are evidence prose, not scope. A criterion cites the files it proves something about —
 * the pre-existing test it has to keep green, the module it may not duplicate, the file it explicitly says
 * **not** to touch — and counting those as work is how a leaf that changes two files reads as "overweight".
 * Measured 2026-09-30 taking suite 08's re-run (run `s08r8`, BOARD F-086): leaf `e811808c`'s five planner-written
 * criteria named four paths, one of them named precisely because the criterion says not to duplicate it, and
 * that count alone sent the leaf through `applyDeterministicLeafSplit`. The file budget is read from what the
 * item says it will **produce**, never from the criteria that will prove it.
 */
export function impliedDeliverablePaths(input: { title: string; description?: string }): string[] {
  return extractImpliedFilePaths([input.title, input.description ?? ""].join("\n"));
}

/**
 * The repository's own checks a block of text requires, in the vocabulary the runner resolves.
 *
 * Delegates to `application/pm/work-item-checks.ts` — the same list the closure gate and the worker read —
 * so `make check`, `pytest`, `cargo test` and `npm test` all count as one `test` requirement, and text a
 * splitter wrote in another repository's vocabulary counts as whatever it names. That last part is the
 * measured self-amplification of BOARD F-086: the splitter's own npm sentence re-triggered the npm detector
 * and made its child overweight in turn.
 */
export function impliedRequiredChecks(text: string): string[] {
  return inferRequiredCheckScripts(text);
}

/**
 * Why an item is overweight, or that it is not. One rule, read by the planner and the executor alike.
 */
export function assessWorkItemBudget(input: {
  title: string;
  description?: string;
  acceptanceCriteria?: string[];
}): WorkItemBudgetAssessment {
  const files = impliedDeliverablePaths(input);
  const checks = impliedRequiredChecks((input.acceptanceCriteria ?? []).join("\n"));
  const reasons: string[] = [];
  // The reason names no path on purpose. It is written into the split item a reader sees and into the
  // children's descriptions, and a description that lists four paths is itself over the file budget — the
  // splitter would then hand its own children a reason to be split again, which is the self-amplification
  // measured on run `s08r8` in its npm shape. Callers that want the list have `files`.
  if (files.length > LEAF_FILE_BUDGET_MAX) {
    reasons.push(`names ${files.length} file paths in its scope (max ${LEAF_FILE_BUDGET_MAX})`);
  }
  // **One file is one file: the check budget cannot split it.** Measured 2026-12-07 on suite 21's `s21r5`: the leaf
  // *"Extend test/duration.test.js with compound-form cases without weakening the existing four"* named **one** file
  // and required more than the two checks it is allowed, so the splitter cut it into three slices — and one of the
  // slices was cut again — leaving the run with 26 work items for a defect, an untested function and a dependency
  // question (BOARD F-189). The splitter's only lever is the file list, so a leaf that names one path has nothing to
  // split along; the checks it names are one run of that repository's suite, not three concerns.
  if (files.length > 1 && checks.length > LEAF_CHECK_BUDGET_MAX) {
    reasons.push(
      `requires ${checks.length} checks in its acceptance criteria (max ${LEAF_CHECK_BUDGET_MAX}): ${checks.join(", ")}`,
    );
  }
  return {
    files,
    checks,
    overweight: reasons.length > 0,
    reason: reasons.join("; "),
  };
}

export interface PlanValidationIssue {
  code:
    | "too_few_leaves"
    | "thin_description"
    | "missing_verifiable_ac"
    | "overweight_files"
    | "overweight_scripts"
    | "too_few_leaves_in_phase"
    | "invalid_vertical_slice"
    | "undefined_requirement_reference"
    | "dangling_parent_ref"
    | "invalid_dependency_graph"
    | "pre_change_evidence_in_change_leaf"
    | "unrequested_evidence_artifact"
    | "criterion_requires_unrunnable_invocation"
    | "defect_plan_without_reproduction"
    | "defect_plan_too_large"
    | "criterion_depends_on_later_leaf"
    | "missing_coherence_dependency";
  message: string;
  title?: string;
}

/**
 * A requirement identifier, as a plan cites it: `R1`, `R12`, and the range forms `R1-R5` / `R1–R5`.
 *
 * The boundary classes are load-bearing. Without them `R1` matches inside `JSON1` and `ORDER1`, and a rule
 * that fires on unrelated text is a rule the repair pass will be sent chasing for no reason.
 */
const REQUIREMENT_ID_PATTERN = /(?<![A-Za-z0-9_])(R\d{1,3})(?![A-Za-z0-9_])/gi;
const REQUIREMENT_RANGE_PATTERN = /(?<![A-Za-z0-9_])R(\d{1,3})\s*[–—-]\s*R?(\d{1,3})(?![A-Za-z0-9_])/gi;

/**
 * Requirement identifiers a plan can actually be checked against.
 *
 * Taken from the plan's own vertical slices, which are the only place a plan declares `requirement_ids`.
 * Deliberately **not** taken from prose: a criterion saying *"requirements live in the phase description"* is
 * the defect, not the definition.
 */
export function declaredRequirementIds(plan: PlannedProject): Set<string> {
  const declared = new Set<string>();
  for (const slice of plan.vertical_slices ?? []) {
    for (const id of slice.requirement_ids ?? []) declared.add(id.trim().toLowerCase());
  }
  return new Set([...declared].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })));
}

/**
 * Requirement identifiers a block of text names, ranges expanded.
 *
 * Measured 2026-09-29 by suite 07 run 19, which is why this exists: the phase container's third acceptance
 * criterion read *"Requirement statements R1-R5 are each covered by at least one leaf acceptance criterion, with
 * no requirement left unowned"* and **`R1`–`R5` appeared nowhere else in the project** — not in a document, not
 * in a work item, not in the journal. So the phase gate the plan wrote for itself could be neither satisfied
 * nor falsified, and the front office raised it as a required question without being asked to (BOARD F-071).
 * A criterion that names something the phase must cover has to name something that exists.
 */
export function referencedRequirementIds(text: string): string[] {
  const referenced = new Set<string>();
  for (const match of text.matchAll(REQUIREMENT_ID_PATTERN)) {
    referenced.add(match[1]!.toLowerCase());
  }
  for (const match of text.matchAll(REQUIREMENT_RANGE_PATTERN)) {
    const from = Number(match[1]);
    const to = Number(match[2]);
    if (!Number.isFinite(from) || !Number.isFinite(to)) continue;
    const [low, high] = from <= to ? [from, to] : [to, from];
    // A range wider than 200 identifiers is not a requirement list, and expanding one would produce a finding
    // the reader cannot act on. The literal endpoints are still reported.
    if (high - low > 200) {
      referenced.add(`r${from}`);
      referenced.add(`r${to}`);
      continue;
    }
    for (let n = low; n <= high; n += 1) referenced.add(`r${n}`);
  }
  // Ordered by number, not by the order the two passes happened to find them: this list is printed into a
  // finding a model is asked to act on, and `R1, R3, R2` reads as a defect in the report rather than in the plan.
  return [...referenced].sort((a, b) => Number(a.slice(1)) - Number(b.slice(1)));
}

export interface PlanValidationResult {
  ok: boolean;
  issues: PlanValidationIssue[];
  leafCount: number;
  minTotalLeaves: number;
  sliceIssues: string[];
}

/**
 * Clauses that name a path in order to **forbid** it.
 *
 * A path in a title or a description is not automatically a deliverable. A plan freezes files as often as it
 * creates them — *"No change to `words.py` semantics or `WORD_RE`"*, *"`tests/test_words.py` is the existing
 * contract and must stay green unmodified"*, *"Do not edit `pyproject.toml` here"* — and a prohibition read as
 * a deliverable list inverts the constraint it states.
 *
 * Measured 2026-10-04 on suite 08's fourth re-run (`s08r11`, BOARD F-099). A leaf's description carried the
 * plan's freeze, and the splitter derived the slice's **touch scope** from it: the child was created with
 * *"a declared touch scope of `src/textstats/words.py, tests/test_words.py, src/textstats/stats.py`"* — the
 * first two being precisely the two files the parent said must not be modified. The job that ran on that child
 * added `rank_words()` back into the frozen `words.py`, `make check` went green, and the platform reported
 * success. The same extraction is what the file budget is counted from, so a leaf that says *do not touch* more
 * than three files was also **split for being too large**, which it is not: it names nothing to write.
 *
 * A clause, not a whole text: `Touch only: a.py, b.py. Do not edit c.py.` must yield `a.py, b.py`.
 *
 * The vocabulary is deliberately narrow and deliberately **not** a list of imperative verbs. It names only
 * words that state a prohibition, because the two errors are not equally bad: failing to notice a prohibition
 * leaves today's behaviour (the path is counted, as it would be without this rule), while noticing one that is
 * not there **drops a deliverable** from a scope and from a budget. So `keep` and `without` are out — they
 * appear in ordinary positive sentences (`Create src/a.py and keep make lint green without new files`) — and an
 * unrecognised phrasing fails **open**, keeping the path.
 *
 * Clause splitting is by sentence, except where a sentence mixes the two — see `isPathProhibited`, which
 * decides **per occurrence** for that reason.
 */
const PROHIBITION_TRIGGER_PATTERN =
  /\b(?:do not|don't|does not|must not|mustn't|never|no changes? to|no (?:new|other|further)|avoid|leave|forbid|prohibit|frozen|untouched|unmodified|unchanged|read-only|readonly|not to)\b(?:\s+\w+)?/gi;

/**
 * A verb that asks for a file to be written.
 *
 * Read only to tell a mixed clause apart — `Create stats.py and do not write tests.py` names two paths and
 * treats them opposite ways, so which one is frozen depends on whether an instruction sits between the
 * prohibition and the path.
 */
/**
 * A prohibition word that is really an exclusion of everything **except** the path beside it.
 *
 * `no other modified path` and `nothing else changed` do not freeze the file they are listed with; they are how a
 * plan says "only this one". Read as a prohibition they freeze the leaf's own deliverable.
 */
const EXCLUSIONARY_TRIGGER = /\b(?:no other|nothing else|no further|every other)\b/i;

const POSITIVE_INSTRUCTION_PATTERN =
  /\b(?:create|write|add|implement|update|edit|modify|change|refactor|extract|move|rename|replace|introduce|document)\b/gi;

/**
 * The nouns a prohibition can name as **its own object** instead of a path.
 *
 * `no new dependency`, `no framework`, `no new top-level directory`, `no formatting churn` — each states a rule about
 * a kind of thing, and the path that follows in the same clause is being described, not frozen. This is the same
 * reading {@link EXCLUSIONARY_TRIGGER} makes for `no other` and `nothing else`, one step wider: what follows the
 * trigger is the object the prohibition is about.
 */
const NON_PATH_OBJECT_PATTERN =
  /(?:dependenc|framework|lockfile|churn|whitespace|annotation|f-string|stdlib|indent(?:ation)?\b|column)/i;

/**
 * The frame that **introduces a deliverable**: a path a plan asks to exist rather than a path it protects.
 *
 * `In the new file packages/orders/test/summary.test.js, use plain node:assert/strict with no framework and no new
 * dependency` names one path and two prohibitions, and neither prohibition is about that path: they quantify a
 * *dependency* and a *framework*. Read as a freeze, the leaf's own deliverable became unwritable.
 *
 * Measured 2026-11-23 on suite 19 run `s19r22`, scenario M: the plan wrote exactly that sentence, `deriveFrozenPaths`
 * returned `["packages/orders/test/summary.test.js"]` for the leaf whose acceptance criterion is *"packages/orders/
 * test/summary.test.js exists and asserts …"*, the write boundary refused it, and the job was failed
 * `WORKER_NO_DELIVERABLES: The task finished without writing or updating any files in the repository` — three times,
 * with the checkout untouched. The platform froze the file it had ordered.
 *
 * The frame list is the vocabulary a plan uses to hand a path to the leaf — *the new file*, *create*, *add*, *exists*,
 * *must be created* — and it is read only for the occurrence it introduces, so a freeze stated elsewhere in the same
 * clause still holds.
 */
const DELIVERABLE_FRAME_PATTERN =
  /(?:\bnew\s+files?\b|\bcreate[sd]?\b|\badd(?:s|ed)?\b|\bmust\s+(?:exist|be\s+created|be\s+written|be\s+added)\b|\bexists?\b|\bthe\s+file\s+to\s+(?:create|write|edit)\b)\s*(?:[\w`'"'"'/-]+[\s,]*){0,3}$/i;

/**
 * Whether this occurrence of a path is one the text asks to exist.
 *
 * The frame is a **positive** frame, so a negated one is not a deliverable: `Do not create src/d.ts` names a path the
 * text forbids, and reading `create` out of context would unfreeze it — the polarity rule one layer down.
 */
function isPathRequested(text: string, index: number): boolean {
  const window = text.slice(Math.max(0, index - 80), index);
  if (!DELIVERABLE_FRAME_PATTERN.test(window)) return false;
  return !/(?:\bdo not|\bdon't|\bdoes not|\bmust not|\bnever|\bnot to)\b[^.]{0,40}$/i.test(window);
}

/**
 * Whether one **occurrence** of a path, at `index` in `text`, sits under a prohibition.
 *
 * Per occurrence rather than per sentence, because plans mix the two in one sentence and a reader that
 * classifies the sentence as a whole has to get one of them wrong. The rule: a prohibition in the clause covers
 * what follows it, unless a positive instruction sits between the prohibition and this occurrence.
 *
 * Two consequences worth stating, because they are why this is written the way it is:
 *
 * - *"`tests/test_words.py` is the existing contract and must stay green unmodified"* puts the path **before**
 *   its prohibition word and is still a freeze. Nothing here requires the trigger to come first.
 * - A clause with no prohibition at all is never a freeze, so a path that is merely described (`words.py`
 *   exports `count_words`) stays writable.
 */
function isPathProhibited(text: string, index: number): boolean {
  const clauseStart =
    Math.max(
      text.lastIndexOf(". ", index - 1),
      text.lastIndexOf("\n", index - 1),
      text.lastIndexOf("; ", index - 1),
    ) + 1;
  const clauseEnd = [text.indexOf(". ", index), text.indexOf("\n", index), text.indexOf("; ", index)]
    .filter((position) => position >= 0)
    .reduce((lowest, position) => Math.min(lowest, position), text.length);
  const clause = text.slice(clauseStart, clauseEnd);

  // Both patterns are global and `matchAll` honours `lastIndex`: reset it, or a later call reads from the
  // middle of a different string.
  PROHIBITION_TRIGGER_PATTERN.lastIndex = 0;
  const triggers = [...clause.matchAll(PROHIBITION_TRIGGER_PATTERN)].map((match) => ({
    start: clauseStart + (match.index ?? 0),
    end: clauseStart + (match.index ?? 0) + match[0].length,
  }));
  if (triggers.length === 0) return false;

  // A verb inside the prohibition phrase is part of the prohibition, not an instruction beside it: without this,
  // `No change to words.py` reads as "change" — an instruction to write — and cancels itself.
  POSITIVE_INSTRUCTION_PATTERN.lastIndex = 0;
  const instructions = [...clause.matchAll(POSITIVE_INSTRUCTION_PATTERN)]
    .map((match) => clauseStart + (match.index ?? 0))
    .filter((position) => !triggers.some((trigger) => position >= trigger.start && position < trigger.end));

  const beforePath = triggers.filter((trigger) => trigger.start < index);
  // A trigger that quantifies **other** paths does not prohibit the path it sits after — it excludes it.
  //
  // Measured 2026-11-09 on suite 19 run `s19r11`: the D1 leaf's own acceptance criterion read
  // *"`git status --porcelain` shows exactly `M src/ledger/parse.py` and no other modified, added, renamed,
  // deleted or untracked path."* — the sentence that **proves** the change froze the file the leaf exists to
  // change, so the plan refused its own write, the job died `WORKER_INCOMPLETE_MUTATIONS`, and the item could not
  // close. The same words in a plan ("no other", "nothing else", "every other") always mean the opposite.
  const occurrences = pathOccurrences(text);
  const afterPath = triggers.some((trigger) => {
    if (trigger.start < index) return false;
    if (EXCLUSIONARY_TRIGGER.test(text.slice(trigger.start, trigger.end))) return false;
    // A prohibition after a list of paths applies to the last path it names, not to every path earlier in
    // the same sentence: "Repair src/lib.rs ... and tests/parser.rs compile unchanged" freezes only the latter.
    return !occurrences.some((occurrence) => occurrence.index > index && occurrence.index < trigger.start);
  });
  const lastInstruction = instructions.filter((position) => position < index).pop() ?? -1;

  if (beforePath.length > 0) {
    // **An exclusion names the one path the prohibition does not cover.** "Do not change X or any file
    // other than Y" protects X and leaves Y writable; it must not freeze Y (suite 25 / F-293).
    const lastBeforeTrigger = beforePath[beforePath.length - 1];
    if (/\b(?:other than|except(?: for)?|apart from|besides)\b/i.test(text.slice(lastBeforeTrigger.start, index))) {
      return false;
    }
    // **A prohibition that names its own object is about that object.** `no new dependency, per CONTRIBUTING.md`
    // states a rule about dependencies; it does not freeze the document it cites, and `no framework` does not freeze
    // the test file the same sentence hands over. Read as a blanket prohibition, each of these froze a path the
    // clause merely mentions — measured 2026-11-23 on suite 19 run `s19r22`, scenario M, where the leaf's two
    // deliverables came back frozen and the job that was ordered to create them was failed for creating nothing.
    const namesItsOwnObject = NON_PATH_OBJECT_PATTERN.test(
      text.slice(beforePath[beforePath.length - 1].start, index),
    );
    if (namesItsOwnObject) return false;
    const lastTrigger = beforePath[beforePath.length - 1].start;
    return lastInstruction === -1 || lastInstruction < lastTrigger;
  }
  // The path comes **before** its prohibition word — "`tests/test_words.py` … must stay green unmodified" —
  // which is a freeze too, unless this clause also asks for it.
  return afterPath && lastInstruction === -1;
}

/** Every path occurrence in a text, in first-seen order, with where it sits. */
function pathOccurrences(text: string): Array<{ path: string; index: number }> {
  const found: Array<{ path: string; index: number }> = [];
  FILE_PATH_PATTERN.lastIndex = 0;
  for (const match of text.matchAll(FILE_PATH_PATTERN)) {
    const path = match[0].replace(/^\.\//, "");
    if (RUNTIME_NAME_PATTERN.test(path)) continue;
    found.push({ path, index: match.index ?? 0 });
  }
  return found;
}

/**
 * The paths a block of text asks for, with the ones it forbids removed.
 *
 * @param text - Title and description, or any plan text a deliverable list is derived from.
 * @returns Distinct repo-relative paths, in first-seen order.
 */
export function extractImpliedFilePaths(text: string): string[] {
  const permitted = pathOccurrences(text)
    // A path in a command invocation is the **subject** of a command, not a deliverable: `run node src/cli.js
    // 1h30m` names the program it runs. Read as work, that occurrence kept `src/cli.js` in the file budget even
    // when the same leaf said *"no change to src/cli.js"*, and a two-file repair read as four and was split
    // (BOARD F-219, measured on suite 21's `s21r14`).
    .filter((occurrence) => !isCommandInvocation(text, occurrence.index))
    // An explicit relative executable (`./run-tests.sh`) in a criterion is a command to run, not a
    // deliverable to create, unless a deliverable frame asks for it (suite 25 / F-290).
    .filter((occurrence) => !(text.startsWith("./", occurrence.index) && !isPathRequested(text, occurrence.index)))
    .filter((occurrence) => !isPathProhibited(text, occurrence.index) || isPathRequested(text, occurrence.index))
    .map((occurrence) => occurrence.path);
  return [...new Set(permitted)];
}

/**
 * The runners that make the token after them a command's operand rather than a file this leaf owes.
 *
 * Deliberately a closed list of what a plan actually writes in an invocation (`node src/cli.js`, `npm test`,
 * `pytest tests/test_x.py`, `git -C <path>`): a heuristic over "anything followed by a slash" would re-classify
 * deliverables. `extractImpliedFilePaths` is the one reader; the invocation gate for criteria is separate
 * (`unrunnableInvocations`).
 */
const COMMAND_RUNNER_PATTERN =
  /\b(?:node|npm|npx|pnpm|yarn|bun|deno|python3?|pytest|cargo|go|make|bash|sh|zsh|git|ruby|java|mvn|gradle|dotnet)\s+(?:run\\s+|--test\\s+|-C\\s+[^\\s]+\\s+)?$/i;

function isCommandInvocation(text: string, index: number): boolean {
  const window = text.slice(Math.max(0, index - 40), index);
  return COMMAND_RUNNER_PATTERN.test(window);
}

/**
 * The paths a block of text **freezes**: the ones named in a clause that forbids them.
 *
 * This is the other half of {@link extractImpliedFilePaths}, and the half that makes a plan's freeze
 * enforceable. A plan states its freezes in prose as reliably as it states its deliverables —
 * *"No change to `words.py` semantics or `WORD_RE`"*, *"`tests/test_words.py` is the existing contract and
 * must stay green unmodified"*, *"DO NOT TOUCH: `src/textstats/words.py`, `tests/test_words.py`"* — and prose
 * that nothing reads is decoration (BOARD F-098). Reading it once, here, is what lets the constraint be
 * enforced by a path comparison rather than re-interpreted by every model turn: the same sentence costs no
 * tokens after this and cannot be forgotten by a later step.
 *
 * Narrow on purpose, in both directions:
 *
 * - Only clauses that state a prohibition contribute. A path merely *mentioned* — `words.py` exports
 *   `count_words` — is not frozen, because over-freezing blocks legitimate work, and a plan that cannot be
 *   followed is worse than one that can be ignored.
 * - A path that is also asked for is not frozen, and the deliverable wins: `Create stats.py; do not touch
 *   words.py` freezes the second and not the first, and a text that both names and asks for the same path is
 *   read as asking.
 *
 * Matching is an exact repo-relative path, which is the granularity a plan writes these at. A directory prefix
 * is deliberately **not** expanded into its files: `do not touch tests/` freezing `tests/test_words.py` is a
 * rule this cannot infer without inventing one.
 *
 * @param text - Title, description, and criteria, joined.
 * @returns Distinct frozen paths, in first-seen order. Empty when the text forbids nothing.
 */
export function extractForbiddenFilePaths(text: string): string[] {
  const prohibited = [
    ...new Set(
      pathOccurrences(text)
        // A path the same text hands to the leaf as a deliverable is not frozen, whatever prohibitions share its
        // clause: the deliverable wins (`DELIVERABLE_FRAME_PATTERN`).
        .filter((occurrence) => isPathProhibited(text, occurrence.index) && !isPathRequested(text, occurrence.index))
        .map((occurrence) => occurrence.path),
    ),
  ];
  const writable = new Set(extractImpliedFilePaths(text));
  return prohibited.filter((path) => !writable.has(path));
}


/**
 * **A freeze never covers the leaf's own deliverable.**
 *
 * Measured 2026-12-07 on suite 21's `s21r6`. The leaf whose scope read *"Scope, exactly two files: 1. `src/duration.js`
 * — replace the three patterns … 2. `test/duration.test.js` …"* was dispatched with
 * `["test/", "README.md", "package.json", "package-lock.json", "src/duration.js"]` frozen. Its own required file was
 * on the list, so the worker's write boundary refused `src/duration.js` — correctly, per its own rule — and the job
 * spent eleven iterations reporting a blocker it could not clear: the leaf could not be done by any seat, and nothing
 * had said so before the dispatch (BOARD F-192).
 *
 * Two readings, both structural rather than a third wording rule:
 *
 * - a frozen **file** that the leaf names as a deliverable is dropped, because a plan that orders a file and freezes
 *   it has contradicted itself and the deliverable is the half the suite measures;
 * - a frozen **directory** that *contains* a deliverable is dropped too, because `test/` freezes `test/duration.test.js`
 *   the moment anybody makes the boundary read prefixes — which is what the neighbouring slice wrote, and what the
 *   worker's message already claimed.
 *
 * Substring matching would drop `src/duration.js` from the freeze for a leaf that writes `src/duration.test.js`, so the
 * containment test is a path-segment one: equal, or a `dir/` prefix ending at a boundary.
 */
export function freezeCoversPath(frozen: string, path: string): boolean {
  const whole = frozen.replace(/^\.\//, "").trim().replace(/\/+$/, "");
  const target = path.replace(/^\.\//, "").trim();
  if (!whole || !target) return false;
  return target === whole || target.startsWith(`${whole}/`);
}

/** Whether a frozen entry covers any of the paths a leaf must produce. */
function coversAnyDeliverable(frozen: string, deliverables: Set<string>): boolean {
  for (const deliverable of deliverables) {
    if (freezeCoversPath(frozen, deliverable)) return true;
    // The other direction: the leaf names a directory and the freeze names a file inside it.
    if (freezeCoversPath(deliverable, frozen)) return true;
  }
  return false;
}

/**
 * The frozen paths of a work item: those it declares, and those its own prose forbids.
 *
 * Declared paths come first and are kept whether or not the prose repeats them, so a plan can freeze a file
 * it never mentions. The derived ones close the gap for a plan written before this existed, which is every
 * plan the platform has already accepted: the freeze the operator was told about is in the text either way.
 */
export function deriveFrozenPaths(input: {
  title: string;
  description?: string;
  acceptanceCriteria?: string[];
  declared?: string[];
}): string[] {
  const text = [input.title, input.description ?? "", ...(input.acceptanceCriteria ?? [])].join("\n");
  const declared = (input.declared ?? []).map((path) => path.replace(/^\.\//, "").trim()).filter(Boolean);
  // **A stored freeze does not outrank the item's own deliverable.** A plan that froze the file it ordered was fixed
  // in the reading, but the freeze is *persisted* on the work item (`work_items.frozen_paths_json`), so an item
  // planned before the fix carries the wrong list and every dispatch of it freezes its own artifact again — measured
  // 2026-11-23 on suite 19 run `s19r22`, scenario M, where seven dispatches of one leaf landed nothing while a fresh
  // plan written after the fix derived an empty freeze. Subtracting the text's deliverables here makes the item's own
  // criteria the last word, which is what a plan means by "this file must exist".
  const requested = new Set(extractImpliedFilePaths(text));
  return [
    ...new Set([
      ...declared.filter((path) => !coversAnyDeliverable(path, requested)),
      ...extractForbiddenFilePaths(text).filter((path) => !coversAnyDeliverable(path, requested)),
    ]),
  ];
}

export function extractImpliedNpmScripts(text: string): string[] {
  const found = new Set<string>();
  for (const { pattern, script } of SCRIPT_PATTERNS) {
    if (pattern.test(text)) found.add(script);
  }
  return [...found];
}

export function hasVerifiableAcceptanceCriterion(criteria: string[] | undefined): boolean {
  // The pattern above knows the ecosystem spellings it grew up with; the runner's vocabulary is the list the
  // worker and the closure actually resolve. A checkout that declares one check — suite 10's `textstats` and its
  // root `make check` — must be plannable, or the lead retries until its budget stops with no plan (F-250).
  return (criteria ?? []).some(
    (criterion) => VERIFIABLE_AC_PATTERN.test(criterion) ||
      /\brun_check\b/i.test(criterion) ||
      /\bdeclared check\b/i.test(criterion) && /\b(?:output|exit code)\b/i.test(criterion) ||
      inferRequiredCheckScripts(criterion).length > 0,
  );
}

export function plannedLeaves(items: PlannedWorkItem[]): PlannedWorkItem[] {
  return items.filter((item) => !isContainerPlannedItem(item, items));
}

function plannedLeavesInExecutionOrder(items: PlannedWorkItem[]): PlannedWorkItem[] {
  const sorted = sortWorkItemsForCreation(items);
  const byTitle = new Map<string, PlannedWorkItem>();
  const parentByTitle = new Map<string, string | undefined>();
  const creationIndex = new Map<string, number>();
  for (const [index, item] of sorted.entries()) {
    const key = item.title.toLowerCase();
    const parent = item.parent_ref?.toLowerCase();
    parentByTitle.set(key, parent && byTitle.has(parent) ? parent : undefined);
    byTitle.set(key, item);
    creationIndex.set(key, index);
  }
  const children = new Map<string, PlannedWorkItem[]>();
  for (const item of sorted) {
    const parent = parentByTitle.get(item.title.toLowerCase());
    if (!parent) continue;
    const siblings = children.get(parent) ?? [];
    siblings.push(item);
    children.set(parent, siblings);
  }
  for (const siblings of children.values()) {
    siblings.sort((a, b) => creationIndex.get(a.title.toLowerCase())! - creationIndex.get(b.title.toLowerCase())!);
  }
  const ordered: PlannedWorkItem[] = [];
  const visited = new Set<string>();
  const visit = (item: PlannedWorkItem): void => {
    const key = item.title.toLowerCase();
    if (visited.has(key)) return;
    visited.add(key);
    const nested = children.get(key) ?? [];
    if (nested.length === 0) ordered.push(item);
    else nested.forEach(visit);
  };
  for (const item of sorted) if (!parentByTitle.get(item.title.toLowerCase())) visit(item);
  // A malformed cycle may leave nodes outside the persisted root tree. Visit them once so validation stays total.
  sorted.forEach(visit);
  return ordered;
}

function coherenceLeafEdges(strategy: string | undefined): Array<{ before: number; after: number }> {
  if (!strategy) return [];
  const edges = new Map<string, { before: number; after: number }>();
  const clauses = strategy.split(/[,;.]\s*(?=(?:and\s+)?leaf(?:ves)?\s+\d)/i);
  const leafGroup = /\bleaf(?:ves)?\s+((?:\d+)(?:\s*(?:,|and|&)\s*\d+)*)/gi;
  for (const clause of clauses) {
    const groups = [...clause.matchAll(leafGroup)].map((match) => ({
      index: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      ordinals: [...(match[1] ?? "").matchAll(/\d+/g)].map((ordinal) => Number(ordinal[0])),
    }));
    for (let index = 0; index + 1 < groups.length; index += 1) {
      const current = groups[index]!;
      const next = groups[index + 1]!;
      const relation = clause.slice(current.end, next.index);
      const direction = /\bbefore\b/i.test(relation) ? "before" : /\bafter\b/i.test(relation) ? "after" : undefined;
      if (!direction) continue;
      for (const left of current.ordinals) {
        for (const right of next.ordinals) {
          const edge = direction === "before" ? { before: left, after: right } : { before: right, after: left };
          if (edge.before === edge.after) continue;
          edges.set(`${edge.before}:${edge.after}`, edge);
        }
      }
    }
  }
  return [...edges.values()];
}

export function plannedPhaseContainers(items: PlannedWorkItem[]): PlannedWorkItem[] {
  const roots = items.filter((item) => !item.parent_ref);
  const withChildren = roots.filter((item) => isContainerPlannedItem(item, items));
  return withChildren.length > 0 ? withChildren : roots;
}

/** Count leaf tasks anywhere under a container (direct and nested). */
export function countLeavesUnderPhase(
  phase: PlannedWorkItem,
  items: PlannedWorkItem[],
): number {
  if (!isContainerPlannedItem(phase, items)) return 1;
  const phaseKey = phase.title.toLowerCase();
  let total = 0;
  for (const child of items) {
    if (child.parent_ref?.toLowerCase() !== phaseKey) continue;
    if (isContainerPlannedItem(child, items)) {
      total += countLeavesUnderPhase(child, items);
    } else {
      total += 1;
    }
  }
  return total;
}

export function isOverweightPlannedLeaf(leaf: PlannedWorkItem): boolean {
  return assessWorkItemBudget({
    title: leaf.title,
    description: leaf.description,
    acceptanceCriteria: leaf.acceptance_criteria,
  }).overweight;
}

export function validatePlan(
  plan: PlannedProject,
  input: {
    intent: string;
    granularity: PlanGranularity;
    mode?: "greenfield" | "incremental";
    requireVerticalSlices?: boolean;
    /** Leaves the project already holds, so an incremental defect plan cannot grow past the cap. */
    existingLeafCount?: number;
    /**
     * Require **every** acceptance criterion to name a produced artifact or declared check, not merely one per
     * leaf. Used by the LLM planner so a judgement criterion such as "JSON tags match API specification exactly"
     * is sent to repair instead of becoming a block the worker cannot close (F-332/F-333).
     */
    strictCriteria?: boolean;
  },
): PlanValidationResult {
  const items = plan.work_items;
  const leaves = plannedLeaves(items);
  const phases = plannedPhaseContainers(items);
  const budget = complexityBudget(input.intent, input.granularity, phases.length || undefined);
  const issues: PlanValidationIssue[] = [];
  const sliceIssues = plan.vertical_slices?.flatMap((slice) => validateVerticalSlicePlan([{
    id: slice.id,
    title: slice.title,
    outcome: slice.outcome,
    requirementIds: slice.requirement_ids,
    workItemIds: slice.work_item_ids,
    evidenceKinds: slice.evidence_kinds,
  }]).issues) ?? [];
  for (const message of sliceIssues) issues.push({ code: "invalid_vertical_slice", message });
  const incremental = input.mode === "incremental";
  if (input.requireVerticalSlices && (!plan.vertical_slices || plan.vertical_slices.length === 0)) {
    issues.push({ code: "invalid_vertical_slice", message: "Product plan must contain at least one vertical slice with an observable outcome." });
  }

  if (!incremental && leaves.length < budget.minTotalLeaves) {
    issues.push({
      code: "too_few_leaves",
      message: `Plan has ${leaves.length} leaf tasks; granularity ${input.granularity} requires at least ${budget.minTotalLeaves}.`,
    });
  }

  // A `parent_ref` that names no node in this plan is a reference to nothing, and it used to end the call
  // altogether: the phase-key resolver followed it into the node itself and `submit_intent` answered
  // `Maximum call stack size exceeded` on every attempt for the project afterwards (BOARD F-103, re-measured
  // 2026-11-23 on suite 19's run `s19r23`). Reported here so the repair pass sees it, because the resolver can
  // only stand the node up as its own root and carry on.
  const plannedTitles = new Set(items.map((item) => item.title.toLowerCase()));
  for (const item of items) {
    if (!item.parent_ref) continue;
    if (plannedTitles.has(item.parent_ref.toLowerCase())) continue;
    issues.push({
      code: "dangling_parent_ref",
      title: item.title,
      message:
        `"${item.title}" names its parent as "${item.parent_ref}", which no work item in this plan carries. ` +
        "Name a node the plan contains, or drop `parent_ref` so the item stands on its own — an unresolvable " +
        "reference is a plan defect, not a wiring one.",
    });
  }

  // Containment is already an ordering relation: children must finish before their container can close.
  // Explicit dependency edges against that relation deadlock dispatch (F-132), so reject them while the
  // model can still repair the plan instead of persisting work that can never be released.
  const itemByTitle = new Map(items.map((item) => [item.title.toLowerCase(), item]));
  const parentByTitle = new Map(items.map((item) => [item.title.toLowerCase(), item.parent_ref?.toLowerCase()]));
  const dependencyByTitle = new Map(items.map((item) => [
    item.title.toLowerCase(),
    (item.depends_on ?? []).map((dependency) => dependency.toLowerCase()),
  ]));
  for (const item of items) {
    const key = item.title.toLowerCase();
    for (const dependency of dependencyByTitle.get(key) ?? []) {
      const dependencyItem = itemByTitle.get(dependency);
      if (!dependencyItem) continue;
      const dependencyKey = dependencyItem.title.toLowerCase();
      if (dependencyKey !== parentByTitle.get(key)) {
        let ancestor = parentByTitle.get(key);
        while (ancestor) {
          if (ancestor === dependencyKey) {
          issues.push({
            code: "invalid_dependency_graph",
            title: item.title,
            message: `"${item.title}" depends on its ancestor "${dependencyItem.title}"; the ancestor already waits for its children. Remove this dependency to avoid a deadlock.`,
          });
          break;
          }
          ancestor = parentByTitle.get(ancestor);
        }
      }
      if (dependencyKey === parentByTitle.get(key)) {
        issues.push({
          code: "invalid_dependency_graph",
          title: item.title,
          message: `"${item.title}" depends on its parent "${dependencyItem.title}"; the parent already waits for this child. Remove this dependency to avoid a deadlock.`,
        });
      }
      // A container cannot depend on its descendant: its completion is derived from that descendant.
      let descendantParent = parentByTitle.get(dependencyKey);
      while (descendantParent) {
        if (descendantParent === key) {
          issues.push({
            code: "invalid_dependency_graph",
            title: item.title,
            message: `"${item.title}" depends on its descendant "${dependencyItem.title}"; a container cannot wait on a child it contains. Remove this dependency to avoid a deadlock.`,
          });
          break;
        }
        descendantParent = parentByTitle.get(descendantParent);
      }
    }
  }
  const visitingDependencies = new Set<string>();
  const visitedDependencies = new Set<string>();
  const visitDependencies = (key: string, path: string[]): void => {
    if (visitingDependencies.has(key)) {
      const cycle = [...path, key].map((title) => itemByTitle.get(title)?.title ?? title).join(" → ");
      issues.push({ code: "invalid_dependency_graph", title: itemByTitle.get(key)?.title, message: `Dependency cycle: ${cycle}. Remove an edge so the plan can be executed.` });
      return;
    }
    if (visitedDependencies.has(key)) return;
    visitingDependencies.add(key);
    for (const dependency of dependencyByTitle.get(key) ?? []) {
      if (itemByTitle.has(dependency)) visitDependencies(dependency, [...path, key]);
    }
    visitingDependencies.delete(key);
    visitedDependencies.add(key);
  };
  for (const key of itemByTitle.keys()) visitDependencies(key, []);

  // The coherence statement is part of the plan contract. If it names a numbered leaf order, every asserted
  // edge must also exist in the graph the apply path stores; otherwise the operator gets prose ordering only
  // (BOARD F-072).
  const executionLeaves = plannedLeavesInExecutionOrder(items);
  for (const edge of coherenceLeafEdges(plan.coherence_strategy)) {
    const source = executionLeaves[edge.before - 1];
    const dependent = executionLeaves[edge.after - 1];
    if (!source || !dependent) continue;
    const hasEdge = (dependent.depends_on ?? []).some(
      (dependency) => dependency.trim().toLowerCase() === source.title.toLowerCase(),
    );
    if (hasEdge) continue;
    issues.push({
      code: "missing_coherence_dependency",
      title: dependent.title,
      message:
        `coherence_strategy says leaf ${edge.before} ("${source.title}") must precede leaf ${edge.after} ` +
        `("${dependent.title}"), but the plan omits the dependency edge. Add the edge or correct the ` +
        "coherence strategy before approval.",
    });
  }

  // Leaves execute in the plan's tree order, and a later leaf cannot run until every earlier leaf is done.
  // A criterion that names an artifact only a later leaf promises therefore cannot be satisfied at closure.
  // Catch the explicit path dependency here so the existing repair pass can move the criterion or its producer
  // before the plan is persisted (BOARD F-079).
  // A verification job can name the paths it reads. It cannot produce them.
  // Use the dispatch policy so the plan and the job agree on its write boundary.
  const producedPaths = executionLeaves.map((leaf) => new Set(
    inferReadOnlyJob([leaf.title, leaf.description ?? "", ...(leaf.acceptance_criteria ?? [])].join("\n"))
      ? []
      : impliedDeliverablePaths({ title: leaf.title, description: leaf.description }),
  ));
  const commandEvidenceInGeneratedDocument = (leaf: PlannedWorkItem, criterion: string): boolean => {
    const writesDocument = impliedDeliverablePaths({ title: leaf.title, description: leaf.description })
      .some((path) => /\.md$/i.test(path));
    return writesDocument && /\bcommands?\b/i.test(criterion) &&
      /\b(quoted|listed|documented|in the document)\b/i.test(criterion) &&
      /\b(executed|run|invoked|behaved|exit(?:s|ed)?)\b/i.test(criterion);
  };
  for (const [leafIndex, leaf] of executionLeaves.entries()) {
    const scope = [leaf.title, leaf.description ?? ""].join("\n");
    const observesExistingPath = (path: string): boolean => {
      if (!inferReadOnlyJob([scope, ...(leaf.acceptance_criteria ?? [])].join("\n"))) return false;
      return scope.split(/[\n;]/).some(clause => {
        const index = clause.toLowerCase().indexOf(path.toLowerCase());
        if (index < 0) return false;
        return /\b(?:inspect|read|examine|review)\b[^.\n]{0,60}$/i.test(clause.slice(0, index)) &&
          !/\b(?:new|future|after|created|will)\b/i.test(clause.slice(0, index));
      });
    };
    const laterProducers = new Map<string, PlannedWorkItem>();
    for (let producerIndex = leafIndex + 1; producerIndex < executionLeaves.length; producerIndex += 1) {
      for (const path of producedPaths[producerIndex] ?? []) {
        laterProducers.set(path.toLowerCase(), executionLeaves[producerIndex]!);
      }
    }
    for (const criterion of leaf.acceptance_criteria ?? []) {
      const explicitFuturePaths = extractImpliedFilePaths(criterion)
        .filter(path => !observesExistingPath(path))
        .map((path) => ({ path, producer: laterProducers.get(path.toLowerCase()) }))
        .filter((entry): entry is { path: string; producer: PlannedWorkItem } => Boolean(entry.producer));
      const futurePaths = explicitFuturePaths.length > 0
        ? explicitFuturePaths
        : commandEvidenceInGeneratedDocument(leaf, criterion)
          ? executionLeaves.slice(leafIndex + 1).flatMap((producer, offset) => {
            const implementationScope = `${producer.title}\n${producer.description ?? ""}`;
            if (!/\b(cli|command[- ]line|entry point|executable)\b/i.test(implementationScope)) return [];
            const path = [...(producedPaths[leafIndex + 1 + offset] ?? [])][0];
            return path ? [{ path, producer }] : [];
          })
          : [];
      if (futurePaths.length === 0) continue;
      const blocked = futurePaths[0]!;
      issues.push({
        code: "criterion_depends_on_later_leaf",
        title: leaf.title,
        message:
          `"${leaf.title}" requires evidence for "${blocked.path}", but later leaf "${blocked.producer.title}" ` +
          "produces that path and earlier leaves must close first. Move the criterion after its producer, move " +
          "the producer earlier, or change the plan so the criterion can be satisfied in this leaf's order.",
      });
    }
  }

  // An acceptance criterion may only cite requirements the plan itself declares. Checked for every item and
  // not just leaves, because the measured case was the **phase container's** own criterion — the one the phase
  // gate is scored against, where an unfalsifiable requirement does the most damage (BOARD F-071).
  const declaredRequirements = declaredRequirementIds(plan);
  for (const item of items) {
    const text = [item.title, item.description ?? "", ...(item.acceptance_criteria ?? [])].join("\n");
    const missing = referencedRequirementIds(text).filter((id) => !declaredRequirements.has(id));
    if (missing.length === 0) continue;
    issues.push({
      code: "undefined_requirement_reference",
      message:
        `"${item.title}" cites requirement ${missing.length === 1 ? "identifier" : "identifiers"} ` +
        `${missing.map((id) => id.toUpperCase()).join(", ")}, which nothing in this plan defines. ` +
        "Either declare them in the plan's vertical slices (`requirement_ids`) or write the criterion " +
        "against the work-item ids it can see, so the criterion can be satisfied or falsified.",
      title: item.title,
    });
  }

  if (!incremental) {
    for (const phase of phases) {
      const count = countLeavesUnderPhase(phase, items);
      if (count < budget.minLeavesPerPhase) {
        issues.push({
          code: "too_few_leaves_in_phase",
          title: phase.title,
          message: `Phase "${phase.title}" has ${count} leaves; need at least ${budget.minLeavesPerPhase}.`,
        });
      }
    }
  }

  for (const leaf of leaves) {
    const description = leaf.description?.trim() ?? "";
    if (description.length < 200) {
      issues.push({
        code: "thin_description",
        title: leaf.title,
        message: `Leaf "${leaf.title}" description is ${description.length} characters; need at least 200.`,
      });
    }
    if (!hasVerifiableAcceptanceCriterion(leaf.acceptance_criteria)) {
      issues.push({
        code: "missing_verifiable_ac",
        title: leaf.title,
        message: `Leaf "${leaf.title}" acceptance criteria must state observable evidence: a passing check the checkout declares (for example \`make check\` or \`npm test\`), an artifact path, a documented endpoint/UI behavior, or an explicit publication/export/persistence result.`,
      });
    } else if (input.strictCriteria && !/\b(?:audit|phase[- ]gate|independently\s+verify)\b/i.test(leaf.title)) {
      for (const criterion of leaf.acceptance_criteria ?? []) {
        if (hasVerifiableAcceptanceCriterion([criterion])) continue;
        issues.push({
          code: "missing_verifiable_ac",
          title: leaf.title,
          message:
            `Leaf "${leaf.title}" acceptance criterion "${criterion}" names no produced artifact path or ` +
            `declared check. Rewrite it to name a file/path fact (e.g. "File path exists with …") or one ` +
            `of the repository's declared checks.`,
        });
      }
    }
    // One rule for the planner and the executor (see `assessWorkItemBudget`): the file budget counts what the
    // leaf's own scope names, the check budget counts the checks its criteria require in the runner's
    // vocabulary. Reading the criteria's file mentions here is what made a two-file leaf unplannable, and
    // reading npm names here is what made a Python leaf's budget meaningless.
    const assessment = assessWorkItemBudget({
      title: leaf.title,
      description,
      acceptanceCriteria: leaf.acceptance_criteria,
    });
    if (assessment.files.length > LEAF_FILE_BUDGET_MAX) {
      issues.push({
        code: "overweight_files",
        title: leaf.title,
        message: `Leaf "${leaf.title}" implies ${assessment.files.length} files (max ${LEAF_FILE_BUDGET_MAX}): ${assessment.files.slice(0, 6).join(", ")}.`,
      });
    }
    if (assessment.checks.length > LEAF_CHECK_BUDGET_MAX) {
      issues.push({
        code: "overweight_scripts",
        title: leaf.title,
        message: `Leaf "${leaf.title}" lists ${assessment.checks.length} checks (max ${LEAF_CHECK_BUDGET_MAX}): ${assessment.checks.join(", ")}.`,
      });
    }
  }

  // **A repair proves itself before and after, and one leaf cannot be both.** Measured 2026-12-02 on eval suite
  // 21's run `s21r1`: the plan for a one-line defect gave one leaf the pre-fix reproduction, the change, and the
  // criterion to quote the reproduction in its own report. The job edited first (it is one dispatch), the pre-fix
  // output was gone, and the leaf could never close on its own criteria — the product discovered the impossibility
  // two turns later, in prose, instead of at plan time where the model can still split the leaf.
  // **A defect does not grow documentation.** Measured 2026-12-02 on suite 21's run `s21r3`: the plan for one
  // regex opened with *"Record the reproduction in docs/maintenance/bug-1h30m-repro.md"* and closed with a second
  // page of the same kind. Both are files the checkout does not carry, in a repository the request asked to be
  // fixed — the record belongs in the completion report, which every surface already reads.
  //
  // **And a maintenance request is the same promise.** Measured 2026-12-07 on `s21r5`: the plan for the upgrade beat
  // grew a leaf whose whole deliverable was `chalk-upgrade-evidence.md` at the checkout root, and the job then spent a
  // dispatch refusing to write it. A feature request may write its own documentation; a repair or an upgrade adds no
  // page to somebody else's tree (BOARD F-182, F-191).
  const keepsEvidenceOutOfTheTree = readsAsDefectReport(input.intent) || readsAsMaintenanceRequest(input.intent);
  if (keepsEvidenceOutOfTheTree) {
    for (const leaf of leaves) {
      const text = [leaf.title, leaf.description ?? "", ...(leaf.acceptance_criteria ?? [])].join("\n");
      for (const path of inventedEvidencePaths(text)) {
        issues.push(unrequestedEvidenceFinding(leaf.title, path));
      }
    }
  }

  // **A defect is one concern, and a six-item phase structure is not a small repair.** Measured 2026-12-11 on
  // suite 21's `s21r40`: a two-line fix arrived as six leaves (inspect, document, fix, test, verify two ways),
  // one of them writing `docs/bug-report-combined-duration.md` into the checkout (BOARD F-258). The reproduction,
  // the change, and the check that proves it are the whole plan; the evidence belongs in the completion report.
  const DEFECT_LEAF_BUDGET_MAX = 4;
  const totalDefectLeaves = (input.existingLeafCount ?? 0) + leaves.length;
  // **A maintenance request is one concern too.** Suite 21 beat 3 ("this function has no test. Add one, but do not
  // change its behavior") was planned as six leaves — one read plus five separate test-case leaves, with the
  // function's behavior misdescribed. The same cap that keeps a defect plan small applies to a maintenance request.
  const smallRepairOrMaintenance = readsAsDefectReport(input.intent) || readsAsMaintenanceRequest(input.intent);
  if (smallRepairOrMaintenance && totalDefectLeaves > DEFECT_LEAF_BUDGET_MAX) {
    issues.push({
      code: "defect_plan_too_large",
      title: leaves[0]?.title ?? "plan",
      message:
        `A defect report is one concern: this project would hold ${totalDefectLeaves} leaves after this plan ` +
        `(max ${DEFECT_LEAF_BUDGET_MAX}). Keep the reproduction, the change, and the check that proves it; put ` +
        "the evidence in the completion report instead of adding inspection, documentation or extra verification leaves.",
    });
  }

  // **A defect report owes a leaf that reproduces it.** Measured 2026-12-07 on `s21r5`: the plan for a one-line
  // defect carried three implementation leaves and one evidence leaf and **no reproduction at all**, so the fix
  // landed first, the regression test followed it, and the repository's declared check is green on both sides — the
  // red-then-green pair the oracle asks for cannot exist. `F-175` refuses a leaf that owes the measurement and lands
  // the change; nothing required the measurement to exist (BOARD F-188).
  if (readsAsDefectReport(input.intent) && !leaves.some((leaf) => isReproductionLeaf(leaf))) {
    issues.push(missingReproductionFinding());
  }

  // **An agent cannot run an arbitrary command, so a criterion that quotes one is unmeetable.** Measured 2026-12-03
  // on suite 21's `s21r4`: `node src/cli.js 1h30m` was required by the reproduction leaf and again by the fix leaf,
  // and the worker's only command tool resolves checks the repository *declares*. Read for every plan, not only a
  // defect report: the tool boundary does not change with the intent.
  for (const leaf of leaves) {
    const text = [leaf.title, leaf.description ?? "", ...(leaf.acceptance_criteria ?? [])].join("\n");
    for (const invocation of unrunnableInvocations(text)) {
      issues.push(unrunnableInvocationFinding(leaf.title, invocation));
    }
  }

  for (const leaf of leaves) {
    const owed = preChangeCriteriaOf(leaf);
    if (owed.length === 0) continue;
    if (!landsAChange([leaf.title, leaf.description ?? "", ...(leaf.acceptance_criteria ?? [])].join("\n"))) continue;
    issues.push(preChangeEvidenceFinding(leaf.title, owed[0] ?? ""));
  }

  return {
    ok: issues.length === 0,
    issues,
    leafCount: leaves.length,
    minTotalLeaves: incremental ? 0 : budget.minTotalLeaves,
    sliceIssues,
  };
}

/** Drop thin / unverifiable leaves. Overweight leaves stay so recursive expansion can split them. */
export function dropInvalidLeaves(plan: PlannedProject): PlannedProject {
  const items = plan.work_items;
  const work_items = items.filter((item) => {
    if (isContainerPlannedItem(item, items) || !item.parent_ref) return true;
    const description = item.description?.trim() ?? "";
    if (description.length < 200) return false;
    if (!hasVerifiableAcceptanceCriterion(item.acceptance_criteria)) return false;
    return true;
  });
  return { ...plan, work_items };
}

export function formatPlanValidationIssues(issues: PlanValidationIssue[]): string {
  return issues.map((issue) => `- [${issue.code}] ${issue.message}`).join("\n");
}
