import { existsSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

/**
 * @module application/pm/deliverable-requirements
 *
 * **A job that is asked to observe is not asked to write**, read once and used for two decisions.
 *
 * Why this module exists, and why it now answers two questions instead of one. Measured 2026-11-08 on suite 19's
 * runs `s19r5` and `s19r6` (BOARD F-093), on an evidence-only leaf whose own description said *"Independent
 * verification only — make NO source edits"*: the job ran the repository's declared checks, recorded
 * `checkResults.test: true`, wrote no source — and was failed with `WORKER_NO_DELIVERABLES`, because the
 * mutation count was zero. The classifier below was taught the wording, and the retry then **succeeded by
 * writing an unrequested audit file** (`packages/orders/test/by-status.audit.md`), which is the same defect with
 * its sign flipped: the job was let through by an exemption from the deliverables rule, while nothing stopped it
 * from writing into a checkout the emperor had asked to be left alone.
 *
 * So the reading is one reading and it has two consumers:
 *
 * - {@link inferRequiresDeliverables} — the deliverables gate (a job that must not write must not be failed for
 *   not writing);
 * - {@link inferReadOnlyJob} — the **write boundary** (a job that must not write is refused when it tries).
 *
 * A rule with only the first half is an exemption, and an exemption is not a constraint.
 */

/**
 * Objectives that state the work is observation, verification or analysis rather than a change.
 *
 * The vocabulary is deliberately the words a plan actually writes for such a leaf, each one measured on a run:
 * `Review only`, `read-only`, `Investigate only`, `analysis only`, `verification only`, `evidence only`,
 * `no file changes`, `no code changes`, `no source edits`, `writing no files`, and `make NO … edits` in the
 * second-person form `s19r6` used. It is not a taxonomy: prose this list does not recognise leaves the job
 * write-enabled, which is the safe direction for a constraint and the cheap one for a rule.
 *
 * Every `X only` arm accepts the hyphen as well as the space, and the write arms accept `writes` beside `write`.
 * Measured 2026-11-09 on suite 19 run `s19r16`: a slice whose own text opened `VERIFICATION-ONLY slice` and then
 * `writes no file at all` matched **neither** frame, so it was read as a writing leaf — and because a writing leaf is
 * refused for landing no file, the plan's own lead amended it to write `docs/evidence/…` into the checkout it exists
 * to prove untouched. One missed hyphen put a new top-level entry in a legacy tree.
 */
import { owesPreChangeEvidence } from "./reproduction-evidence.js";

const EVIDENCE_ONLY_PATTERN =
  /\b(?:review[- ]only|read[- ]only|investigate[- ]only|analysis[- ]only|verification[- ]only|evidence[- ]only|audit[- ]only|inspection[- ]only|no file changes|no code changes|no (?:source )?edits?\b(?!\s+to\b)|writ(?:e|es|ing|ten) no (?:files?|changes?)|make no (?:source )?(?:edits?|changes?)|writes no file)\b/i;

/**
 * A sentence that **bans this leaf from writing at anything** — the strongest statement of observation there is.
 *
 * Read separately from {@link EVIDENCE_ONLY_PATTERN} because it is a different grammar: a prohibition with a
 * *generic* object. `This leaf must not edit, create or delete anything` and `write nothing to the checkout` say the
 * leaf does not write, whatever else the paragraph goes on to name. A prohibition on a *particular* thing — `do not
 * change the signature`, `do not edit the layout` — is a constraint on a leaf that still writes, and it must not be
 * read this way.
 *
 * Measured 2026-11-23 on suite 19 run `s19r22`. The independent verification leaf's description says, verbatim,
 * *"This leaf must not edit, create or delete anything"*, and the job that ran it was dispatched
 * `requiresDeliverables: true`, obeyed the sentence, and was failed
 * `WORKER_NO_DELIVERABLES: The task finished without writing or updating any files in the repository` — then its
 * blocker froze the leaf and the run stalled one step from the end. The reading had two holes on that paragraph:
 * the negation only reached the first verb of a coordinated list (`must not edit, create or delete`), and the phrase
 * *"(expect exactly two **modified** entries and no untracked paths)"* — a noun describing what `git status` prints —
 * counted as a request to modify.
 */
const WRITING_BAN_PATTERN =
  /\b(?:(?:do not|don't|does not|must not|never|no)\s+(?:(?:edit|create|delete|write|modify|change|touch)\b[\s,]*(?:or\s+|and\s+)?){1,4}(?:anything|any\s+(?:file|files|source|code|path|paths|content)|the\s+(?:checkout|repository|repo|working\s+tree)|a\s+file\b)|(?:edit|create|delete|write|modify|change|touch|add|remove)\s+no\s+(?:files?|paths?|changes?|edits?|director(?:y|ies))\b(?!\s+(?:I\/O|input\/output)\b)|writ(?:e|es|ing|ten)\s+nothing\b|nothing\s+(?:is|was|gets)\s+(?:written|changed|edited)|no\s+(?:\w+\s+){0,4}(?:file|files|source|code|path|paths)\s+(?:\w+\s+){0,4}(?:may|must|should|is|are|will|can)\s+be\s+(?:changed|edited|written|modified|created|deleted|touched))/i;

/**
 * A writing ban **scoped to the files a leaf may change** — which is the licence for those files, not a ban.
 *
 * *"Do not edit any file outside the two target paths"* is how a plan says *change these two files and nothing
 * else*, and `WRITING_BAN_PATTERN` read the first five words and made the leaf read-only. Measured 2026-11-26 on
 * eval suite 20's third live run (`s20r3`): the leaf whose entire purpose was to append `currency` to the service's
 * contract was dispatched `readOnly: true, requiresDeliverables: false`, and its job answered honestly that the
 * edit could not be made. The plan had named the field, the files, the order of the keys and the check — and then
 * forbade the job to write.
 *
 * **Only while the leaf also asks for a change elsewhere in its text.** A bare *"may not write anywhere outside
 * `docs/report.md`"* on a leaf that asks for nothing is a ban with a bound, and reading it as a licence would let
 * a leaf write a file nobody asked it to write.
 */
const SCOPED_WRITING_BAN =
  /\b(?:do not|don't|does not|must not|never|no)\s+(?:(?:edit|create|delete|write|modify|change|touch)\b[\s,]*(?:or\s+|and\s+)?){1,4}(?:anything|any\s+(?:file|files|source|code|path|paths|content)|a\s+file)\s+(?:outside|beyond|other than|except)\b|\b(?:change|edit|modify|write|touch|add|remove|delete|create)\s+no\s+(?:files?|paths?|changes?|edits?|director(?:y|ies))\s+(?:other than|outside|beyond|except)\b/i;

/** Whether the text bans this leaf from writing at all. */
export function bansWriting(text: string): boolean {
  // A reproduction may describe the observed unchanged tree in the past tense.
  if (/\bno files?\b[^.\n]{0,50}\b(?:was|were)\s+(?:created|modified|changed|edited|deleted|written)\b/i.test(text) &&
      /\b(?:read[- ]only|no writes|no file changes)\b/i.test(text)) return true;
  if (!WRITING_BAN_PATTERN.test(text)) return false;
  // The ban is lifted only by a scope bound **and** a request: the two together are a licence.
  if (!SCOPED_WRITING_BAN.test(text)) return true;
  // The bound is read out before the verbs are looked for, so the licence it grants is not itself read as a ban.
  return !asksForAChange(text.replace(SCOPED_WRITING_BAN, " "));
}

/**
 * **A leaf required to leave an empty tree cannot owe a file.**
 *
 * Measured 2026-11-23 on suite 19's run `s19r25`, on `A2 — Execute declared checks and capture baseline failures`.
 * Its `ac-4` reads *"`git status --porcelain` reported at the end of this leaf is empty"*, and its description adds
 * *"do not create any evidence file in the checkout"*, *"do not add files, directories, or docs/"* and *"Phase A must
 * leave the checkout byte-identical"*. The dispatch carried `requiresDeliverables: true` anyway: the agent obeyed,
 * reported the failing output, wrote nothing, and the job was failed `WORKER_NO_DELIVERABLES`. The plan's own lead
 * had even written the workaround into the leaf — *"a job that ends with zero repository mutations may be rejected …
 * that rejection is expected"* — which is the product asking for two mutually exclusive things.
 *
 * So the requirement is read for what it is. It is not a verb list, because no verb list enumerates every way a plan
 * says *do not write*: it is the **tree state the leaf's own evidence demands**. A leaf that must leave
 * `git status` empty may not write, and there is nothing to weigh against it.
 *
 * Deliberately narrow, because the general reading must not come back (BOARD F-157): a criterion that merely
 * *quotes* `git status --porcelain`, or names `make check`, still says nothing about the leaf's obligation. Only an
 * explicit clean-tree requirement fires.
 */
const CLEAN_TREE_PATTERNS = [
  /\bgit status(?:\s+--porcelain)?\b[^.\n]{0,80}\b(?:is|be|are|remains?|stays?|must be|should be|produced|printed|shows?|showed|returns?)\b[^.\n]{0,20}\b(?:empty|clean|no output|nothing)\b/i,
  /\b(?:empty|no output|nothing)\b[^.\n]{0,40}\bgit status\b/i,
  /\b(?:checkout|repository|working tree|tree|worktree)\b[^.\n]{0,60}\b(?:is|are|remains?|stays?|left|must be|must stay)\b[^.\n]{0,30}\b(?:byte-identical|untouched|unmodified|unchanged|pristine|clean)\b/i,
  /\bno\s+(?:files?|paths?|entries|director(?:y|ies))\b[^.\n]{0,40}\b(?:created|modified|added|deleted|written|renamed)\b/i,
];

/**
 * A clean-tree claim **scoped to the files the leaf is not repairing**.
 *
 * *"Every other file in the checkout was left untouched by this leaf"* is what a single-file repair says, and it is
 * the opposite of a writing ban: it presumes the one file changed. Read as a clean-tree requirement it made the leaf
 * read-only, so the repair it was dispatched for could not happen at all — measured 2026-11-23 on suite 19 run
 * `s19r32`, leaf `b5efd0ab`, whose job reported *"this job is read-only (\"do not write, replace or create any file
 * in the checkout\"), and the only file permitted for the fix is `src/ledger/totals.py`"* and landed nothing, with
 * `checks/test_totals.py` still failing (BOARD F-169).
 *
 * The word that decides it is **other**. "This leaf changes no file" bans writing; "no other file changed" describes
 * the blast radius of a leaf that does write.
 */
const OTHER_FILES_SCOPE =
  /\b(?:every|all|any|no|each)\s+other\s+(?:file|files|path|paths|entry|entries|change|changes|source|sources)\b/i;

/**
 * The text with every clause that scopes a clean-tree claim to *other* files removed.
 *
 * Removed clause by clause rather than the whole text being discarded: a leaf may say *"every other file untouched"*
 * **and** *"the checkout must be byte-identical"*, and the second is a writing ban whatever the first says.
 */
function withoutOtherFilesClauses(text: string): string {
  // Split on commas and semicolons as well as sentence ends, because a scoped claim is written inside a list as
  // often as it is written as its own sentence: *"every other file untouched, and the tree byte-identical"*.
  return text
    .split(/(?<=[.!?;,\n])\s/)
    .filter((clause) => !OTHER_FILES_SCOPE.test(clause))
    .join(" ");
}

/**
 * A clean-tree claim is about **the tree it names** — and a leaf names its sibling's tree to say it did not touch it.
 *
 * *"The completion report confirms no file inside the orders-client checkout was written"* is how a leaf on the
 * **service** side states the isolation this whole platform rests on. `CLEAN_TREE_PATTERNS` read `no file … written`
 * and answered *this leaf must leave its tree untouched*, so the leaf that existed to append a field was dispatched
 * `readOnly: true, requiresDeliverables: false`, landed nothing, and reported success over an untouched checkout —
 * measured 2026-11-26 on eval suite 20's sixth run (`s20r6`), one run after the same reading was fixed for the
 * `do not edit any file outside X` phrasing.
 *
 * So clauses naming a **checkout that is not this leaf's** are removed before the tree is read. The paths are the
 * project's own linked checkouts, handed in by the caller that holds them; absent, nothing is filtered and the
 * reading is exactly what it was — the safe direction, because the failure this prevents is a leaf forbidden to
 * write the thing it was sent to write.
 */
function withoutForeignCheckoutClauses(text: string, foreignCheckouts: readonly string[]): string {
  if (foreignCheckouts.length === 0) return text;
  const trimmed = foreignCheckouts.map((path) => path.replace(/\/+$/, "")).filter(Boolean);
  if (trimmed.length === 0) return text;
  // A plan names its siblings both ways, and the shorter one is the common one: the real criterion reads *"no file
  // inside the orders-client checkout was written"*, which carries the directory's name and not its absolute path
  // (suite 20 run `s20r6`). The basename is what identifies a checkout in a sentence, so both are matched — and the
  // **own** checkout's basename is not in this list, which is what keeps the reading honest.
  const names = trimmed.flatMap((path) => {
    const base = path.split("/").filter(Boolean).at(-1);
    return base && base !== path ? [path, base] : [path];
  });
  return text
    .split(/(?<=[.!?;,\n])\s/)
    .filter((clause) => !names.some((name) => clause.includes(name)))
    .join(" ");
}

/**
 * *"No file was added"* beside a list of the files to **modify** is the second half of a scope.
 *
 * > *"Exactly these three paths are modified: src/contract.js, package.json, test/contract.test.js; the completion
 * > report states that no file was added and no check command was added."*
 *
 * That is one sentence doing one job — bound the change — and `CLEAN_TREE_PATTERNS` read the second clause as the
 * opposite of the first: leave the tree untouched. Measured 2026-11-26 on eval suite 20's seventh run (`s20r7`), where
 * it dispatched the service leaf `readOnly: true, requiresDeliverables: false`; three jobs then reported *"this job
 * is read-only, so no edits were made"*, the contract stayed at 1.2.0, and the pair stalled on a sentence that exists
 * to license the edit.
 *
 * Only the *added/created* phrasing, and only when the text names a path it wants changed. A leaf told its tree must
 * be byte-identical, or that `git status` must come out empty, keeps the ban it was given (suite 19 `s19r25`).
 */
const NOTHING_ADDED_PATTERN = /\bno\s+(?:files?|paths?|entries)\b[^.\n]{0,40}\b(?:added|created)\b/i;
const PATH_NAMED_PATTERN = /\b[\w.-]+\/[\w./-]*[\w]\b/;

/**
 * A clean-tree claim **scoped to a directory** — *"no file under `src/` was written"* — and the path it names.
 *
 * Measured 2026-12-02 on eval suite 21's first run (`s21r1`). A leaf whose whole purpose was to add the test that
 * proves a fix — *"add exactly one new test file, `test/report.totalLine.test.js`, no change anywhere under
 * `src/`"* — carried the criterion *"the totalLine function body is unchanged and no file under `src/` was
 * written"*. `CLEAN_TREE_PATTERNS` read `no file … written` as *leave the checkout as you found it*, dispatched the
 * job `readOnly: true`, and the job answered honestly that it could not write the file it was dispatched for:
 * `WORKER_INCOMPLETE_MUTATIONS`, one policy refusal, nothing landed. The leaf then sat `blocked` and the suite's
 * third beat could not be measured at all.
 *
 * A scoped claim is a licence for everything else, which is the reading the plan intended: it names the place that
 * must **not** change so that the change somewhere else is legible. It stays a ban when the leaf names no writable
 * path outside the scope — a leaf told `no file under src/ was written` and asked for nothing else owes no file.
 */
const SCOPED_CLEAN_TREE_CLAIM =
  /\bno\s+(?:files?|paths?|entries)\b[^.\n]{0,40}?\b(?:under|inside|within|in)\s+`?([\w.-]+(?:\/[\w.-]*)*)`?[^.\n]{0,40}?\b(?:created|modified|added|deleted|written|renamed|changed)\b/i;

/** Every path a piece of text names, in either spelling a plan uses (backticked or bare, file or directory). */
function mentionedPaths(text: string): string[] {
  const paths: string[] = [];
  for (const match of text.matchAll(/`([\w.-]+(?:\/[\w./-]*)?)`/g)) paths.push(match[1] ?? "");
  for (const match of text.matchAll(/(?:^|[\s(])([\w.-]+\/[\w./-]*[\w])/g)) paths.push(match[1] ?? "");
  // A root-level file (`README.md`, `package.json`) has no slash; without it, a scoped claim about `src/` was
  // read as a whole-tree demand on a leaf whose writable deliverable was the README (suite 22 `s22r7`, F-235).
  for (const match of text.matchAll(/(?:^|[\s(])([\w.-]+\.[A-Za-z]{1,6})\b/g)) paths.push(match[1] ?? "");
  return paths.map((path) => path.replace(/\/+$/, "")).filter(Boolean);
}

/** The text with every clean-tree claim that is scoped to a directory the leaf also writes outside of removed. */
function withoutScopedCleanTreeClauses(text: string): string {
  let result = text;
  // A clause can name several scopes (`no file under src/ or test/`), so remove one at a time until the claim
  // that survives has no writable path outside it. Reading only the first match left the second scope in place
  // and made a README leaf read-only (suite 22 `s22r7`, BOARD F-235).
  for (let pass = 0; pass < 20; pass += 1) {
    const match = result.match(SCOPED_CLEAN_TREE_CLAIM);
    if (!match) break;
    const scope = (match[1] ?? "").replace(/\/+$/, "");
    if (!scope) break;
    const writesOutside = mentionedPaths(result).some(
      (path) => path !== scope && !path.startsWith(`${scope}/`),
    );
    if (!writesOutside) break;
    result = result.replace(match[0], " ");
  }
  return result;
}

/** Whether the text requires the checkout to be left exactly as it was found. */
export function requiresCleanCheckout(text: string, foreignCheckouts: readonly string[] = []): boolean {
  let whole = withoutForeignCheckoutClauses(
    withoutScopedCleanTreeClauses(withoutOtherFilesClauses(text)),
    foreignCheckouts,
  );
  // The scope reading: a request to change named paths, plus a claim that nothing was *added*.
  if (NOTHING_ADDED_PATTERN.test(whole) && PATH_NAMED_PATTERN.test(whole) && asksForAChange(whole)) {
    whole = whole
      .split(/(?<=[.!?;,\n])\s/)
      .filter((clause) => !NOTHING_ADDED_PATTERN.test(clause))
      .join(" ");
  }
  return CLEAN_TREE_PATTERNS.some((pattern) => pattern.test(whole));
}

/**
 * Verbs that ask for a change to the checkout. Their presence means the work is not observation, whatever else the
 * sentence says — a leaf that says *"implement byStatus and prove the contract is unchanged"* writes.
 */
const CHANGE_VERB_PATTERN =
  /\b(?:implement(?:s|ed|ing)?|add(?:s|ed|ing)?|create[sd]?|creating|write[s]?|writing|wrote|writ(?:e|ten)|fix(?:es|ed|ing)?|modif(?:y|ies|ied|ying)|chang(?:e|es|ed|ing)|updat(?:e|es|ed|ing)|refactor(?:s|ed|ing)?|replac(?:e|es|ed|ing)|remov(?:e|es|ed|ing)|delet(?:e|es|ed|ing)|renam(?:e|es|ed|ing)|mov(?:e|es|ed|ing)|install(?:s|ed|ing)?|migrat(?:e|es|ed|ing)|bump(?:s|ed|ing)?|edit(?:s|ed|ing)?|patch(?:es|ed|ing)?)\b/i;

/**
 * Verbs that ask for proof of the state **as it stands**: the observation a leaf may do without writing anything.
 */
const PROOF_VERB_PATTERN =
  /\b(?:prove[sd]?|proving|verify|verifies|verified|verifying|confirm(?:s|ed|ing)?|check(?:s|ed|ing)?|assert(?:s|ed|ing)?|show(?:s|ed|ing)?|demonstrat(?:e|es|ed|ing)|evidence[sd]?|report(?:s|ed|ing)?|inspect(?:s|ed|ing)?|read(?:s|ing)?|review(?:s|ed|ing)?|audit(?:s|ed|ing)?|establish(?:es|ed|ing)?)\b/i;

/**
 * Whether this objective asks for a change at all.
 *
 * `true` when the work is stated as observation; `false` when the text asks for work to be done. Named for the
 * reader rather than for the pattern, because both call sites ask a question in plain words.
 *
 * **Two ways to be an observation, and the second one was paid for twice.** The vocabulary above catches a leaf that
 * *says* it observes — *read-only*, *verification only*, *writes no file*. A leaf that says nothing of the kind but
 * simply asks for **proof of the state as it stands** is one too: measured 2026-11-09 on suite 19 run `s19r17`,
 * where M's contract-safety leaf is titled *"Prove the @mono/contract surface is unchanged"*, its criteria are
 * `npm test --workspaces` exits 0 and `file exists at packages/contract/package.json`, and it owes no file at all —
 * yet it was failed `WORKER_NO_DELIVERABLES` twice, and L5 on the legacy side for the same reason three times. Each
 * failure cost a job and left a leaf that had done exactly what was asked unclosable.
 *
 * So: a **proof verb and no change verb** is an observation. The change verbs are what keeps this honest — a leaf
 * that says *"implement `byStatus` … and prove the contract is unchanged"* contains *implement*, so it writes, which
 * is the control the lock states. Silence stays the safe direction: a sentence with neither reading requires a file,
 * and a leaf nobody phrased well is a plan defect, not an exemption.
 */
export function isEvidenceOnlyObjective(
  objective: string,
  criteria: string[] = [],
  foreignCheckouts: readonly string[] = [],
): boolean {
  if (hasEvidenceOnlyWording(objective)) return true;
  // A ban on writing is not weighed against the verbs the rest of the paragraph names: a leaf told it may not write
  // cannot be required to produce a file, and a description that lists `git status` fields will always name some
  // (`deliverable-requirements.ts`, suite 19 `s19r22`).
  if (bansWriting(objective)) return true;
  // The tree the leaf's own evidence demands, from either half of what it carries. A leaf that must leave
  // `git status --porcelain` empty cannot also owe a file, and the satisfiable side is the tree — a criterion cannot
  // be met by writing something and then deleting it (`requiresCleanCheckout`, suite 19 `s19r25`). Read the two
  // halves together: a criterion scoped to `src/`/`test/` is a licence for the README the objective names.
  if (requiresCleanCheckout([objective, ...criteria].join("\n"), foreignCheckouts)) {
    return true;
  }
  /**
   * **A reproduction measures the tree as it stands, so it writes nothing.**
   *
   * Measured 2026-12-02 on eval suite 21's run `s21r2`. The plan split correctly — reproduce first, then repair —
   * and the reproduction leaf still read *"Reproduce `node src/cli.js 1h30m` failure **and add grammar tests to
   * test/duration.test.js**"*, with a criterion asking for the run *"on the unmodified checkout"*. Dispatched
   * write-enabled, that job modifies the tree it was sent to observe and leaves a scratch probe file behind, which
   * is what happened. The reading is the pair, not either half: text that owes the pre-change measurement and asks
   * for no change is an observation, whatever verbs the rest of its prose uses to describe what it recorded.
   */
  if (owesPreChangeEvidence(objective) && !asksForAChange(objective)) return true;
  return PROOF_VERB_PATTERN.test(objective) && !asksForAChange(objective);
}

/**
 * The **narrow** reading: the text says out loud that it observes and does not write.
 *
 * Kept separate because the two callers read different kinds of text. An *objective* is prose about the work, so the
 * broader reading above fits it. A **criterion** is the assertion itself — `` `make check` exits 0 `` names a proof
 * verb because a check is what it asks for, and reading that as "this leaf observes, so nothing has to pass" throws
 * away the check the leaf is required to pass. Measured 2026-11-09 minutes after the broader reading landed: suite
 * 19's `eval-brownfield-respect` and the two sibling locks went red because `requiredPassingChecksFor` answered `[]`
 * for every criterion that named a check.
 */
export function hasEvidenceOnlyWording(text: string): boolean {
  return EVIDENCE_ONLY_PATTERN.test(text);
}

/** Markers that make the verb after them a **prohibition**, which is not a request to change anything. */
const NEGATION_PATTERN = /(?:\bdo not|\bdon't|\bdoes not|\bmust not|\bnever|\bwithout|\bno)\s+[\w'\s,-]*$/i;

/**
 * Whether the text asks for a change, reading a prohibition as a prohibition.
 *
 * A plan's own boilerplate forbids as much as it asks: the slice splitter writes *"Do not edit sibling slice files"*
 * into every slice it makes, and a leaf that only proves the state then reads as a leaf that edits files. Measured
 * 2026-11-09 on run `s19r17`: the contract-safety slice carries exactly that sentence, its two criteria are `npm run
 * test` exiting 0 and a `package.json` existing, and it was failed for landing no file.
 *
 * So a change verb counts only when nothing in the twenty characters before it negates it.
 */
export function asksForAChange(text: string): boolean {
  const scan = text.slice(0, 2000);
  const pattern = new RegExp(CHANGE_VERB_PATTERN.source, "gi");
  for (const match of scan.matchAll(pattern)) {
    const before = scan.slice(Math.max(0, (match.index ?? 0) - 24), match.index ?? 0);
    if (NEGATION_PATTERN.test(before)) continue;
    return true;
  }
  return false;
}

/**
 * A leaf whose artifact is a **knowledge page** rather than a file in a checkout.
 *
 * The platform publishes pages through its own tool, and a job is leased into one repository checkout whose write
 * boundary refuses anything outside it. So a leaf told to revise a wiki page, in a tree where it owns nothing, can
 * only ever fail: measured 2026-11-26 on eval suite 20's fourth live run (`s20r4`), where the documentation leaf of
 * a two-repository change ran twice (`d9d2cf51`, `85c418f6`) and each run tried to create a `wiki/` directory in the
 * service checkout and was refused — correctly, and to no purpose.
 *
 * The same class as the audit gate's "this phase owes no file": the artifact lives in the platform's record rather
 * than in somebody else's tree.
 *
 * **Narrow on purpose.** The leaf must name the publication *and* ask for no path of its own. A leaf that publishes
 * and edits a file still owes that file — `namesNoPathOfItsOwn` is what keeps this from becoming "documentation
 * leaves never write", which would let a leaf write code nobody asked for.
 */
export function publishesKnowledgeOnly(objective: string, criteria: string[] = []): boolean {
  const text = [objective, ...criteria].join("\n");
  if (!KNOWLEDGE_PUBLICATION_PATTERN.test(text)) return false;
  return !PATH_TOKEN_PATTERN.test(objective);
}

/** The tool and the artifacts that mean "this leaf publishes a page". */
const KNOWLEDGE_PUBLICATION_PATTERN = /\b(?:propose_wiki_edit|wiki page|wiki pages|knowledge page|project knowledge)\b/i;

/** A path the leaf asks for — the thing that makes it a writing leaf whatever else it says. */
const PATH_TOKEN_PATTERN =
  /(?:^|[\s`'"])(?:[\w.-]+\/)+[\w.-]+\.(?:js|mjs|cjs|ts|tsx|jsx|py|go|rs|rb|java|kt|cs|php|swift|md|json|ya?ml|toml|ini|cfg|sh|sql|html|css)\b/i;

/** Whether the job must produce files. The deliverables gate's question. */
/**
 * A leaf **titled as an action** is an action, whatever its criteria quote.
 *
 * Measured 2026-12-09 on suite 21's `s21r16`: the leaf *"Add parser regression tests for compact durations"*
 * carried criteria about what the report and the file would contain, so `isEvidenceOnlyObjective` read it as
 * evidence and the dispatch was `readOnly: true`. The job stopped, correctly, because its only deliverable was an
 * edit to an existing `test/duration.test.js`; the same happened to the chalk upgrade leaf. The plan states the
 * intent in the title, and the title is the one part written before the evidence prose: a leading write verb is
 * the leaf asking to change the tree.
 *
 * Narrow on purpose: only the **first word of the first line** counts. "Reproduce", "Verify", "Observe", "Audit"
 * and "Capture" are not on the list, so a read-only leaf stays read-only; a leaf titled "Reproduce … and add
 * tests" is still the F-175 shape and is refused at plan time rather than made writable here.
 */
const LEADING_WRITE_VERB =
  /^(?:add|implement|fix|upgrade|update|edit|modify|create|write|rewrite|extend|replace|remove|delete|rename|refactor|migrate|bump|introduce|pin|apply|install|document)\b/i;

/**
 * A plan's own leaf label in front of the action — `L5 —`, `Phase B —`, `Task 2:`, `Step 3 -`, `1.1 `.
 *
 * Measured 2026-12-09 on suite 22's `s22r3` and `s22r6`: the leaves *"L5 — Apply or revert the dotenv
 * upgrade"* and *"1.1 Rewrite totalLine …"* were dispatched read-only although their descriptions ordered a
 * write, because the first token was the plan's label and not the verb. A label is bookkeeping; the verb after
 * it is the intent.
 */
const LEAF_LABEL_PREFIX =
  /^\s*(?:\d+(?:\.\d+)*|[A-Za-z]{1,12}\s*\d+|[A-Za-z]{1,12}\s+[A-Z])\s*[—–:-]?\s*/;

function titledAsAnAction(
  objective: string,
  criteria: readonly string[] = [],
  foreignCheckouts: readonly string[] = [],
): boolean {
  const firstLine = objective.trimStart().split("\n", 1)[0] ?? "";
  const action = firstLine.trim().replace(LEAF_LABEL_PREFIX, "");
  if (!LEADING_WRITE_VERB.test(action)) return false;
  // **A whole-tree clean demand still wins.** A leaf told its checkout must be byte-identical cannot also owe a
  // write, whatever its title says (F-161); a *scoped* clean-tree claim (`no file other than X`) is a licence
  // (F-176) and does not cancel the title. Read the objective and the criteria **together**, because a criterion
  // scoped to `src/`/`test/` is a licence for the README the objective names, and reading it alone made a
  // documentation leaf read-only (suite 22 `s22r7`, BOARD F-235).
  if (requiresCleanCheckout([objective, ...criteria].join("\n"), foreignCheckouts)) {
    return false;
  }
  return true;
}

export function inferRequiresDeliverables(
  objective: string,
  criteria: string[] = [],
  foreignCheckouts: readonly string[] = [],
  checkoutPath?: string,
): boolean {
  if (publishesKnowledgeOnly(objective, criteria)) return false;
  if (titledAsAnAction(objective, criteria, foreignCheckouts)) return true;
  // A criterion that asserts content the checkout does not hold is a deliverable, whatever the prose says: the
  // leaf that says *"this file defines `word_frequencies`"* before the function exists is a leaf that adds it.
  if (checkoutPath && owesAbsentContent([objective, ...criteria], checkoutPath)) return true;
  return !isEvidenceOnlyObjective(objective, criteria, foreignCheckouts);
}

/**
 * Whether the job must not write at all. The write boundary's question.
 *
 * The same reading, so the exemption and the constraint cannot disagree: a job exempted from the deliverables
 * rule is exactly the job that is refused at the write boundary, and a job that may write is failed when it
 * writes nothing.
 */
export function inferReadOnlyJob(
  objective: string,
  criteria: string[] = [],
  foreignCheckouts: readonly string[] = [],
  /** The checkout this job will be leased into, when the caller holds it. */
  checkoutPath?: string,
): boolean {
  if (publishesKnowledgeOnly(objective, criteria)) return true;
  if (titledAsAnAction(objective, criteria, foreignCheckouts)) return false;
  const readOnly = isEvidenceOnlyObjective(objective, criteria, foreignCheckouts);
  // **A leaf that owes a file the checkout does not have is not a read-only leaf.**
  //
  // Read from the checkout rather than from the prose, because the prose is exactly what went wrong. Measured
  // 2026-12-07 on suite 21's `s21r7`: the leaf *"Add regression coverage for compound durations and CLI stdout in
  // test/…"* carried the criteria *"The new file test/compound-duration.test.js contains cases asserting …"* and
  // *"Only test/compound-duration.test.js was added by this job"* — and was dispatched `readOnly: true`,
  // `requiresDeliverables: false`, because its description reads as evidence (*"`npm test` was executed … quoted
  // verbatim"*). The write boundary then refused the only file it existed to write, the job died
  // `WORKER_INCOMPLETE_MUTATIONS`, and the leaf that the suite's failing-before half depends on never ran
  // (BOARD F-194).
  //
  // The rule is one of contradiction: a criterion that says a path **not in the checkout** must exist, contain
  // something, or have been added cannot be met by a job that may not write. A criterion naming a path the checkout
  // already holds (`file exists at packages/contract/package.json`, F-145) stays read-only, which is the case this
  // must not break.
  if (readOnly && checkoutPath && owesAbsentPath([objective, ...criteria], checkoutPath)) return false;
  // The content half of the same contradiction: a criterion that says *"`src/x.py` defines `f`"* cannot be met by
  // a job that may not write when the file does not define `f` yet. Measured 2026-12-10 on suite 08's `s08r28`:
  // Leaf A's title was a noun phrase and its criteria were file facts, so the plan marked it read-only, the job
  // was refused its first write, and two dispatches produced no file. The objective said "add" only after the
  // lead amended it, but the job's `readOnly` had already been decided at plan time.
  if (readOnly && checkoutPath && owesAbsentContent([objective, ...criteria], checkoutPath)) return false;
  return readOnly;
}

/** A criterion asserting a path must exist or change, where that path is not in the checkout. */
const DELIVERABLE_ASSERTION =
  /(?:^|[\s`"'(])((?:[\w.-]+\/)+[\w.-]+\.\w{1,6})\b[^.\n]{0,80}\b(?:contains|is added|is created|is written|was added|was created|was written|must exist|exists\b)/gi;

/** The splitter's own phrasing: a child handed `file exists at <path>` is a child that must produce it. */
const PRESENCE_ASSERTION = /\bfile exists at\s+`?((?:[\w.-]+\/)+[\w.-]+\.\w{1,6})`?/gi;

/**
 * An explicit **create** instruction in the leaf's own prose.
 *
 * Measured 2026-12-09 on suite 22's `s22r2`: the leaf *"CLI contract test in new test/cli.test.js"* said
 * *"Create exactly one new file: test/cli.test.js"*, its criteria quoted the `npm test` output, and the leaf was
 * dispatched read-only because the title is a noun phrase and no criterion used the assertion grammar above. The
 * job could not write the file it was created for. A creation instruction is the plainest deliverable there is.
 */
const CREATION_ASSERTION =
  /\b(?:create|add|write|introduce|produce)\b[^.\n]{0,100}?((?:[\w.-]+\/)+[\w.-]+\.\w{1,6})\b/gi;

/** A creation instruction in a clause that forbids it is not a deliverable. */
function creationIsNegated(text: string, index: number): boolean {
  const before = text.slice(Math.max(0, index - 30), index);
  return /(?:\bdo not|\bdon't|\bdoes not|\bmust not|\bnever|\bwithout|\bno)\b[^.\n]{0,20}$/i.test(before);
}

function owesAbsentPath(texts: readonly string[], checkoutPath: string): boolean {
  const root = resolve(checkoutPath);
  const absent = (named: string): boolean => {
    const cleaned = named.replace(/^\.\//, "").trim();
    if (!cleaned) return false;
    const absolute = resolve(root, cleaned);
    if (relative(root, absolute).startsWith("..")) return false;
    return !existsSync(absolute);
  };
  for (const text of texts) {
    for (const match of text.matchAll(DELIVERABLE_ASSERTION)) {
      if (absent(match[1] ?? "")) return true;
    }
    for (const match of text.matchAll(PRESENCE_ASSERTION)) {
      if (absent(match[1] ?? "")) return true;
    }
    for (const match of text.matchAll(CREATION_ASSERTION)) {
      if (creationIsNegated(text, match.index ?? 0)) continue;
      if (absent(match[1] ?? "")) return true;
    }
  }
  return false;
}

/** A file-fact criterion: `<path> defines|declares|exports [a function named] <symbol>`. */
const FILE_FACT_SYMBOL_ASSERTION =
  /(?:^|[\s`"'(])((?:[\w.-]+\/)+[\w.-]+\.\w{1,6})`?\s+(?:defines|declares|exports)\s+(?:a\s+)?(?:function|class|method|constant|symbol)?\s*(?:named\s+)?`?([A-Za-z_][\w]*(?:_[A-Za-z0-9_]+)+)`?/gi;

/** A file-fact criterion: `<path> contains|includes the literal `<text>``. */
const FILE_FACT_LITERAL_ASSERTION =
  /(?:^|[\s`"'(])((?:[\w.-]+\/)+[\w.-]+\.\w{1,6})`?\s+(?:contains|includes)\s+(?:the\s+)?(?:literal\s+)?`([^`]{3,160})`/gi;

/**
 * A criterion that asserts **content** the checkout does not hold.
 *
 * The path half (`owesAbsentPath`) catches "create test/x.js". This is the other half: the file exists, and the
 * criterion says what it must define or contain, which is not there yet. Measured 2026-12-10 on suite 08's
 * `s08r28`: Leaf A's title was a noun phrase and its criteria were file facts — *"src/textstats/words.py defines a
 * function named word_frequencies"* — so the plan marked it read-only, two dispatches were refused their first
 * write, and the checkout was unchanged. The criteria were the order; the prose just did not say "add".
 *
 * Only a code-shaped symbol (an underscore) or an explicit backticked literal counts, so *"README contains the
 * word the"* does not turn a read-only leaf into a writer.
 */
function owesAbsentContent(texts: readonly string[], checkoutPath: string): boolean {
  const root = resolve(checkoutPath);
  const content = (named: string): string | null => {
    const absolute = resolve(root, named.replace(/^\.\//, "").trim());
    if (relative(root, absolute).startsWith("..")) return null;
    if (!existsSync(absolute)) return "";
    try {
      return readFileSync(absolute, "utf8");
    } catch {
      return "";
    }
  };
  for (const text of texts) {
    for (const match of text.matchAll(FILE_FACT_SYMBOL_ASSERTION)) {
      const source = content(match[1] ?? "");
      if (source === null) continue;
      if (!source.includes(match[2] ?? "")) return true;
    }
    for (const match of text.matchAll(FILE_FACT_LITERAL_ASSERTION)) {
      const source = content(match[1] ?? "");
      if (source === null) continue;
      if (!source.includes(match[2] ?? "")) return true;
    }
  }
  return false;
}
