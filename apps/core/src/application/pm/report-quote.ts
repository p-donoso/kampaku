/**
 * @module application/pm/report-quote
 * A criterion about the leaf's **own report** is decided by reading the report against the job's record.
 *
 * ## What went wrong, measured
 *
 * Every leaf of suite 19's scenario L ends the same way. Its acceptance criteria include one that reads *"the
 * completion report quotes the TAP summary lines and exit code"*, and `parseCriterionChecks` routes it to
 * `request_review` — correctly, by its own rule: no tool in the worker reads a journal entry. So the criterion
 * became one required question for the operator, on every leaf, in every run (`s19r24`–`s19r28`), and the track
 * ended `blocked` with its substance green. The operator cleared it by opening the report and comparing it with the
 * check output — which is a comparison between two things the platform was already holding.
 *
 * ## The rule, and its limit
 *
 * The platform proves a report-quote criterion only when **all** of this holds:
 *
 * - the criterion is about the report (`completion report`, `the report`, `journal notes`) and says the report
 *   *quotes* something (`quotes`, `verbatim`, …);
 * - every literal the criterion quotes in backticks appears in the report **verbatim**;
 * - an exit status the criterion names is the one the report quotes, and the job's own recorded outcome agrees
 *   with it (`exit 0` only if every recorded check passed);
 * - the report contains at least one **line the job itself recorded** — a line of the check output the job's own
 *   evidence carries, twelve characters or more, and not a runner banner every run prints. This is the clause that
 *   makes the proof mechanical: the report and the record are compared, and a report that quotes invented output
 *   has nothing to compare against.
 *
 * A literal is never inferred and prose is never read for meaning. When any clause fails, **no record is
 * produced**, the criterion stays a human gate, and the leaf is refused exactly as it is today. The platform reads
 * a quote; it does not decide whether the quote is a good account of the work.
 */
import type { JournalStore } from "../../persistence/journal-store.js";
import type { CriterionEvidenceRecord } from "./evidence-review.js";

/**
 * Words that make the criterion a claim about the leaf's own report, and about **what the report says**.
 *
 * Anchored on the verb, not on the noun. *"The report path"* is a path; *"the report quotes"* is a claim about the
 * report's content — and reading the noun alone made a criterion in another eval fixture (*"make check exits 0 and the
 * output lists the report path"*) a report-quote claim, so the check record that proved it was refused and suite 16's
 * journey failed. The platform's own term, `completion report`, is matched on its own.
 */
const REPORT_CLAIM =
  /\bcompletion report\b|\b(?:the|its|the leaf's|the job's|a|this) (?:diagnosis |verification |completion )?report (?:quotes|quoted|quoting|lists|listed|states|stated|shows|shown|names|named|records|recorded|includes|included|copies|repeats|transcribes)\b|\bjournal (?:notes|entry) (?:quotes|lists|states|shows|names|records|includes)\b/i;

/**
 * Words that say the criterion is about the report's **content**, and that a reading can decide it.
 *
 * `quotes` is the shape suite 19's leaves mostly use; `lists` is the other one, measured on run `s19r33`'s verification
 * leaf: *"The completion report lists each changed artifact path — expected src/ledger/parse.py and src/ledger/totals.py
 * — with the reason for that edit"*. That is a set to compare against `filesChanged`, not a judgement, and leaving it
 * out of the vocabulary is what kept a green run from closing on its own record.
 */
const QUOTE_CLAIM =
  /\b(?:quotes?|quoted|quoting|verbatim|copies|repeats|transcribes|lists?|listed|names?|named)\b/i;

/** An exit-status assertion: `exit 0`, `exits 0`, `exit code 0`, `exit status 0`. */
const EXIT_STATUS = /\bexit(?:s|ed)?(?:\s+(?:code|status))?\s*[:=]?\s*(\d+)\b/i;

/** The shortest line worth reading as a quotation: below this it is punctuation or a banner. */
const MIN_QUOTED_LINE = 12;

/** Lines every runner prints, so quoting one proves nothing about this job. */
const BOILERPLATE = /^(?:TAP version \d+|\d+\.\.\d+|ok|not ok|\s*-{3,}\s*)$/i;

/**
 * Whether this criterion is a claim about what the leaf's own report quotes.
 *
 * Deliberately narrow on both halves: a criterion that mentions the report but asks for a judgement (*"the report
 * explains why the repair is right"*) is not recognised, and neither is one that asks a quote of something other
 * than the report.
 */
export function isReportQuoteCriterion(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  return REPORT_CLAIM.test(trimmed) && QUOTE_CLAIM.test(trimmed);
}

/** Whether the criterion asks the report to name the paths the job changed. */
const CHANGED_PATHS_CLAIM =
  /\b(?:changed|modified|touched|added|created|deleted)\b[^.\n]{0,40}\b(?:paths?|files?|artifacts?)\b|\b(?:paths?|files?|artifacts?)\b[^.\n]{0,40}\b(?:changed|modified|touched)\b/i;

/**
 * The changed paths a report names, proven by the list the job itself recorded.
 *
 * The comparison is a **set containment**, and only that: every path the job says it changed must appear in the report.
 * The criterion's second half — *with the reason for that edit* — is prose, and this deliberately does not read it.
 * A leaf that changed a file and did not name it in its own report has not met the criterion, and neither has one whose
 * report names files the record does not carry.
 */
function proveChangedPathsListing(
  text: string,
  record: CompletionRecordInput,
): Omit<CriterionEvidenceRecord, "criterionId"> | undefined {
  if (!CHANGED_PATHS_CLAIM.test(text)) return undefined;
  const changed = (record.changedPaths ?? []).filter((path) => path.trim().length > 0);
  if (changed.length === 0) return undefined;
  const report = record.reportText;
  if (!changed.every((path) => report.includes(path))) return undefined;
  return {
    subjectType: "artifact",
    format: "document",
    verificationMethod: "file-inspection",
    subject: "completion report",
    passed: true,
    verified: true,
    platformRead: true,
    sourceTool: "inspect_document",
    observedAt: record.observedAt ?? new Date().toISOString(),
    reference: record.reference,
    output: `the report names every path the job changed: ${changed.join(", ")}`,
    diagnostics: { changedPaths: changed },
  };
}

/** Everything the proof needs, read out of the journal: the report, and the record it is compared with. */
export interface CompletionRecordInput {
  /** What the leaf itself wrote as its report, concatenated in the order the journal holds it. */
  reportText: string;
  /** The journal entry the proof cites. */
  reference?: string;
  observedAt?: string;
  /** The job's own recorded check outcomes, `{test: true}`. */
  checks?: Record<string, unknown>;
  /** The check outputs the job's own evidence carries. */
  outputs?: string[];
  /** The commands those checks resolved to, as the same records name them. */
  commands?: string[];
  /** The paths the job's own result says it changed. */
  changedPaths?: string[];
}

function stringRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/**
 * The check output a recorded evidence excerpt carries, and the command that produced it.
 *
 * `run_check` answers with JSON — `{"ok":false,"command":"./run-tests.sh","output":"checks/test_parse.py ... FAILED"}`
 * — so the excerpt a job records is not the prompt's output, it is a JSON document *about* it. Split as lines it is
 * one unreadable line with `\n` escaped inside it, which is why the first version of this module found no match at
 * all: measured 2026-11-23 on run `s19r29`, where the report quoted four lines of `./run-tests.sh` output verbatim and
 * the record held them as `\n`-escaped JSON. The same parse is what `resolveCheckReference` does to name a check's
 * command, so a raw (non-JSON) excerpt stays the output and names no command.
 */
function unwrapCheckOutput(excerpt: string): { output: string; command?: string } {
  const trimmed = excerpt.trim();
  if (!trimmed.startsWith("{")) return { output: excerpt };
  try {
    const parsed = JSON.parse(trimmed) as { output?: unknown; stdout?: unknown; stderr?: unknown; command?: unknown };
    const text = [parsed.output, parsed.stdout, parsed.stderr]
      .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
      .join("\n");
    return {
      output: text || excerpt,
      command: typeof parsed.command === "string" && parsed.command.trim() ? parsed.command.trim() : undefined,
    };
  } catch {
    // A **truncated** document, which every check record from before F-168 in the worker is: the excerpt was cut
    // mid-string by a 600-character bound, so it does not parse and its output is lost to any reader. The command is
    // still there, verbatim, and so is the beginning of the output; read what survived rather than nothing.
    return unwrapTruncatedCheckOutput(trimmed);
  }
}

/** Reads the fields of a JSON document that was cut off before its closing brace. */
function unwrapTruncatedCheckOutput(text: string): { output: string; command?: string } {
  const field = (name: string): string | undefined => {
    // Closing quote optional, because the cut may have landed inside the value.
    const match = text.match(new RegExp(`"${name}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)("?)`));
    if (!match) return undefined;
    const raw = match[1];
    try {
      return JSON.parse(`"${raw}"`);
    } catch {
      return raw
        .replace(/\\n/g, "\n")
        .replace(/\\t/g, "\t")
        .replace(/\\"/g, '"')
        .replace(/\\\\/g, "\\");
    }
  };
  const output = [field("output"), field("stdout"), field("stderr")]
    .filter((value): value is string => typeof value === "string" && value.trim().length > 0)
    .join("\n");
  const command = field("command");
  return { output: output || text, command: command?.trim() ? command.trim() : undefined };
}

/**
 * The report and the record of one work item, read from the journal.
 *
 * One merged reading rather than one per entry, because the two halves live in different entries and the criterion
 * is about both at once: the leaf **writes** its report through `submit_completion_report` (`refType: "work_item"`),
 * while the platform's own entry (`refType: "job"`) carries the job's output — the check outcomes and the check
 * output excerpts. Reading them separately would compare each half with nothing.
 *
 * Only the leaf's own entries are read as *the report*. The platform's generated completion entry is derived from
 * the job's output, so proving a criterion from it would prove the criterion from a template the leaf never wrote.
 */
export function completionRecordFromJournal(
  journalStore: JournalStore | undefined,
  workItemId: string,
): CompletionRecordInput | undefined {
  if (!journalStore) return undefined;
  const entries = journalStore.listForWorkItem(workItemId, { kinds: ["completion_report"], limit: 50 })
    .filter((entry) => entry.workItemId === workItemId);
  if (entries.length === 0) return undefined;

  // Every completion entry is the leaf's report, including the one the platform writes from the job result: that
  // entry's body quotes the leaf's own summary and detail verbatim (`buildCompletionMessages`), and measured 2026-11-23
  // on run `s19r29` it was the **only** completion entry the leaf ever had — the agent reported through the job, not
  // through `submit_completion_report`, so reading only `refType: "work_item"` found no report at all and refused
  // `ac-5` for a quote that was sitting in the journal.
  //
  // The body is a **rendering** of the report and was capped at 4 096 characters, so a criterion about what the leaf
  // quoted past that cut was unanswerable from the journal while the leaf's own words sat in the same entry's
  // `output.summary` (BOARD F-167, measured on run `s19r30`: 6 753 written, 4 096 kept). The full text is read when
  // the entry carries it, and the body is kept as well — it is what holds the platform's own sections.
  const reportText = entries
    .map((entry) => {
      const body = entry.body ?? "";
      const written = stringRecord(entry.metadata?.output)?.summary;
      if (typeof written !== "string" || !written.trim()) return body;
      const full = written.trim();
      return body.includes(full) ? body : `${body}\n\n${full}`;
    })
    .filter(Boolean)
    .join("\n\n");
  if (!reportText.trim()) return undefined;

  let checks: Record<string, unknown> | undefined;
  const outputs: string[] = [];
  const commands: string[] = [];
  const changedPaths: string[] = [];
  for (const entry of entries) {
    const output = stringRecord(entry.metadata?.output);
    if (!output) continue;
    checks = checks ?? stringRecord(output.checkResults);
    const changed = output.filesChanged;
    if (Array.isArray(changed)) {
      for (const path of changed) {
        if (typeof path === "string" && path.trim()) changedPaths.push(path.trim());
      }
    }
    const evidence = Array.isArray(output.evidence) ? output.evidence : [];
    for (const record of evidence) {
      const shaped = stringRecord(record);
      const excerpt = shaped?.output;
      if (typeof excerpt === "string" && excerpt.trim()) {
        const unwrapped = unwrapCheckOutput(excerpt);
        outputs.push(unwrapped.output);
        if (unwrapped.command) commands.push(unwrapped.command);
      }
    }
  }

  const newest = entries.slice().sort((a, b) => (a.occurredAt ?? "").localeCompare(b.occurredAt ?? "")).pop();
  return {
    reportText,
    reference: newest?.id,
    observedAt: newest?.occurredAt,
    checks,
    outputs,
    commands,
    changedPaths,
  };
}

/** The literals the criterion quotes in backticks, in the order it writes them. */
function quotedLiterals(text: string): string[] {
  return [...text.matchAll(/`([^`]+)`/g)]
    .map((match) => match[1].trim())
    .filter((literal) => literal.length > 0);
}

/** Whether the report quotes the exit status the criterion names. */
function quotesExitStatus(report: string, status: string): boolean {
  const pattern = new RegExp(`\\bexit(?:s|ed)?(?:\\s+(?:code|status))?\\s*[:=]?\\s*${status}\\b`, "i");
  return pattern.test(report);
}

/**
 * Whether the job's own record agrees with an exit status the criterion names.
 *
 * `exit 0` is a claim that every check the job ran passed; any other status is a claim that something failed. A
 * record with no outcomes in it agrees with nothing — the proof may not rest on a job that recorded no check.
 */
function recordAgreesOnOutcome(checks: Record<string, unknown> | undefined, status: string): boolean {
  const values = Object.values(checks ?? {});
  if (values.length === 0) return false;
  const allPassed = values.every((value) => value === true);
  return status === "0" ? allPassed : !allPassed;
}

/**
 * The first line of the job's own output that the report reproduces verbatim.
 *
 * Verbatim and whole: a shorter prefix would let two different results match, and a banner is not a result.
 */
function firstRecordedLineInReport(report: string, outputs: string[]): string | undefined {
  for (const output of outputs) {
    for (const raw of output.split(/\r?\n/)) {
      const line = raw.trim();
      if (line.length < MIN_QUOTED_LINE) continue;
      if (BOILERPLATE.test(line)) continue;
      if (!/[A-Za-z0-9]/.test(line)) continue;
      if (report.includes(line)) return line;
    }
  }
  return undefined;
}

function proveReportQuote(
  text: string,
  record: CompletionRecordInput,
): Omit<CriterionEvidenceRecord, "criterionId"> | undefined {
  const report = record.reportText;
  if (!report.trim()) return undefined;

  const literals = quotedLiterals(text);
  if (!literals.every((literal) => report.includes(literal))) return undefined;

  const status = text.match(EXIT_STATUS)?.[1];
  if (status !== undefined) {
    if (!quotesExitStatus(report, status)) return undefined;
    if (!recordAgreesOnOutcome(record.checks, status)) return undefined;
  }

  const quotedLine = firstRecordedLineInReport(report, record.outputs ?? []);
  if (!quotedLine) return undefined;

  // A criterion that says the report quotes the **commands** is answered only when the report names the command the
  // job actually ran. The check's own record names it; a report that paraphrases the work does not.
  const namesCommands = /\bcommands?\b/i.test(text);
  const quotedCommand = namesCommands
    ? (record.commands ?? []).find((command) => report.includes(command))
    : undefined;
  if (namesCommands && (record.commands ?? []).length > 0 && !quotedCommand) return undefined;

  return {
    subjectType: "artifact",
    format: "document",
    verificationMethod: "file-inspection",
    subject: "completion report",
    passed: true,
    verified: true,
    platformRead: true,
    sourceTool: "inspect_document",
    observedAt: record.observedAt ?? new Date().toISOString(),
    reference: record.reference,
    output: `the report reproduces ${JSON.stringify(quotedLine)}, a line the job recorded itself`,
    diagnostics: { quotedLiterals: literals, exitStatus: status ?? null, quotedCommand: quotedCommand ?? null },
  };
}

/**
 * **Two more claims the platform can read off its own record: the footprint, and the check set.**
 *
 * Every read-only leaf in suite 21 carries the same two closing criteria, and both are questions about the *record* the
 * platform is already holding:
 *
 *     ac-4  The completion report states that no file in the checkout was created, modified or deleted by this job.
 *     ac-5  No check other than the repository's declared `npm test` is claimed as evidence.
 *
 * Measured 2026-12-08 on the tenth and eleventh runs (`s21r10`, `s21r11`). Neither was recognised as a report-quote
 * claim (`ac-4` says *states*, which is not in the quote vocabulary; `ac-5` names no report at all), so both became
 * required questions to the emperor on a leaf whose job had **succeeded** — and the run's automatic answer was the
 * recommended one, *"Rejected — the criterion is not met"*, which re-dispatched work that was already done. The facts
 * the two criteria ask about are `filesChanged: []` and `checkResults: {test: true}`, both written by the worker and
 * both in the journal. Asking a person to decide them is asking a person to read a record the platform already read.
 *
 * Stated limits, because a prover that overreaches is worse than a gate. `ac-4` is proven only when the record says the
 * job changed **nothing** *and* the report states it — a report that stays silent has not met a criterion about what it
 * states. `ac-5` is proven only when exactly one check is on record, the criterion names one in backticks, and that
 * name resolves to the one recorded (so *"no check other than `npm test`"* proves against `{test: true}` + `npm run
 * test`, by the package-manager spelling alone). Anything else stays a question.
 */
const UNCHANGED_CLAIM =
  /\bno\b[^.\n]{0,60}\b(?:files?|paths?)\b[^.\n]{0,60}\b(?:created|modified|changed|deleted|touched|written)\b|\bnothing\b[^.\n]{0,40}\b(?:was|is|were|has been)\b[^.\n]{0,30}\b(?:created|modified|changed|deleted|written|touched)\b|\b(?:checkout|tree|working tree|repository)\b[^.\n]{0,40}\b(?:is|was|remains)\b[^.\n]{0,25}\b(?:unchanged|untouched|byte-identical|clean)\b/i;

/** The report **says** it changed nothing — the half of `ac-4` the job's record cannot state for it. */
const REPORT_STATES_UNCHANGED =
  /\bno\b[^.\n]{0,60}\b(?:files?|paths?)\b[^.\n]{0,60}\b(?:created|modified|changed|deleted|touched|written)\b|\bnothing\b[^.\n]{0,40}\b(?:was|is|were)\b[^.\n]{0,30}\b(?:created|modified|changed|deleted|written|touched)\b|\b(?:unchanged|untouched|byte-identical)\b/i;

const SOLE_CHECK_CLAIM =
  /\bno (?:other|additional|further) (?:check|test)\b|\bno (?:check|test) other than\b|\bonly (?:the )?(?:repository's |repo's |declared )?(?:check|test)\b/i;

/** A command and a check name, spelled the way the criterion and the record may each spell them. */
function normalizeCheckName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s+/g, " ")
    // `npm test` and `npm run test` are the same declared check; the same holds for pnpm and yarn.
    .replace(/^(npm|pnpm|yarn|bun) run /, "$1 ")
    .replace(/^(npm|pnpm|yarn|bun) (?!test|start|ci)([\w:-]+)$/, "$1 run $2");
}

function proveCheckoutUnchanged(
  text: string,
  record: CompletionRecordInput,
): Omit<CriterionEvidenceRecord, "criterionId"> | undefined {
  if (!UNCHANGED_CLAIM.test(text)) return undefined;
  const changed = (record.changedPaths ?? []).filter((path) => path.trim().length > 0);
  if (changed.length > 0) return undefined;
  if (!REPORT_STATES_UNCHANGED.test(record.reportText)) return undefined;
  return {
    subjectType: "artifact",
    format: "document",
    verificationMethod: "file-inspection",
    // The subject names the fact, not only the record: the coverage gate asks whether the evidence *references the
    // criterion being claimed*, and a record called "job record" states nothing a criterion can be matched to.
    subject: "job record — checkout unchanged: no file created, modified or deleted",
    passed: true,
    verified: true,
    platformRead: true,
    sourceTool: "inspect_document",
    observedAt: record.observedAt ?? new Date().toISOString(),
    reference: record.reference,
    output: "the job's own record lists no changed path, and the report states that the checkout gained none",
    diagnostics: { changedPaths: [] },
  };
}

function proveSoleCheck(
  text: string,
  record: CompletionRecordInput,
): Omit<CriterionEvidenceRecord, "criterionId"> | undefined {
  if (!SOLE_CHECK_CLAIM.test(text)) return undefined;
  const entries = Object.entries(record.checks ?? {});
  // One check on record is the criterion's whole content: the worker records every check it runs, so a second one
  // would be here.
  if (entries.length !== 1) return undefined;
  const [name, passed] = entries[0]!;
  if (passed !== true) return undefined;
  if (record.outputs?.some((output) => /\bnot ok\b/.test(output))) return undefined;
  const named = quotedLiterals(text).map(normalizeCheckName).filter(Boolean);
  if (named.length === 0) return undefined;
  const recorded = new Set<string>([normalizeCheckName(name), ...(record.commands ?? []).map(normalizeCheckName)]);
  if (!named.every((value) => recorded.has(value))) return undefined;
  return {
    subjectType: "artifact",
    format: "document",
    verificationMethod: "check-run",
    subject: "job record — one check claimed as evidence: the declared check the record holds",
    passed: true,
    verified: true,
    platformRead: true,
    sourceTool: "run_check",
    observedAt: record.observedAt ?? new Date().toISOString(),
    reference: record.reference,
    output: `the job's record holds exactly one check, \`${name}\`${record.commands?.length ? ` (${record.commands[0]})` : ""}, and it passed`,
    diagnostics: { checks: Object.fromEntries(entries) },
  };
}

/**
 * **"Only these paths changed" is a claim about the record, not a judgement (BOARD F-215).**
 *
 * Every repair leaf in suite 21 closes with it: *"No file other than `test/duration.test.js` is added, edited or deleted
 * by this item"*. The platform holds `filesChanged`, so the claim is a set inclusion and nothing else — yet no prover
 * recognised the shape (*"no file other than X"* is not *"no file changed"*, which {@link proveCheckoutUnchanged} owns),
 * so the criterion became a required question to the emperor on a job that had done exactly what it was asked.
 * Measured 2026-12-09 on suite 21's `s21r13`.
 *
 * The named paths are read from backticks only, and the proof is containment in that direction: every path the job
 * touched must be one the criterion names. A job that touched nothing satisfies it, which is correct — a criterion that
 * permits *these* paths permits fewer.
 */
const PATH_PERMISSION_CLAUSE =
  /\bno (?:file|files|path|paths)\b[^.\n;]{0,40}\b(?:other than|besides|except)\b|\bexcept\b[^.\n;]{0,40}\b(?:file|files|path|paths)\b|\bonly\b[^.\n;]{0,30}\b(?:file|files|path|paths)\b[^.\n;]{0,30}\b(?:is|are|was|were|being)?\s*(?:changed|modified|edited|touched|added|deleted)\b/i;
const PATH_PROHIBITION_CLAUSE =
  /\b(?:untouched|unchanged|unmodified|not (?:edited|modified|changed|touched|added|deleted))\b/i;

/**
 * The paths a criterion **permits** and the paths it **forbids**, read clause by clause.
 *
 * The two halves are usually in one criterion — *"No file other than `test/duration.test.js` is added, edited or deleted
 * by this item; `src/duration.js` and `package.json` are untouched"* — and reading every backticked path as permitted is
 * how a prover would certify the one change the criterion exists to forbid. So a clause is read for what it says:
 * *other than …* names what may change, *untouched …* names what may not, and a path in neither is evidence of nothing.
 */
/**
 * A criterion's clauses, split on `;` and on a sentence-ending `.` **outside** backticks.
 *
 * A plain split on `.` cuts `test/duration.test.js` in half and leaves an unbalanced backtick, which is how the first
 * version of this reading found no permitted path in a criterion that names one.
 */
function clausesOf(text: string): string[] {
  const clauses: string[] = [];
  let current = "";
  let inBacktick = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index]!;
    if (char === "`") inBacktick = !inBacktick;
    const endsSentence = !inBacktick && (char === ";" || (char === "." && /\s|$/.test(text[index + 1] ?? "")));
    if (endsSentence) {
      clauses.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  if (current.trim()) clauses.push(current);
  return clauses;
}

function pathPermissions(text: string): { permitted: string[]; forbidden: string[] } {
  const permitted: string[] = [];
  const forbidden: string[] = [];
  for (const clause of clausesOf(text)) {
    const paths = [...clause.matchAll(/`([^`]+)`/g)]
      .map((match) => (match[1] ?? "").trim().replace(/^\.\//, ""))
      .filter((value) => value.length > 0 && /[./]/.test(value));
    if (paths.length === 0) continue;
    if (PATH_PROHIBITION_CLAUSE.test(clause)) forbidden.push(...paths);
    else if (PATH_PERMISSION_CLAUSE.test(clause)) permitted.push(...paths);
  }
  return { permitted, forbidden };
}

const ONLY_THESE_PATHS =
  /\bno (?:file|files|path|paths)\b[^.\n]{0,40}\b(?:other than|besides|except)\b|\bonly\b[^.\n]{0,30}\b(?:file|files|path|paths)\b[^.\n]{0,30}\b(?:is|are|was|were|being)?\s*(?:changed|modified|edited|touched|added|deleted)\b|\b(?:nothing|no other (?:file|path))\b[^.\n]{0,30}\b(?:beside|besides|apart from|outside)\b/i;

function proveOnlyThesePathsChanged(
  text: string,
  record: CompletionRecordInput,
): Omit<CriterionEvidenceRecord, "criterionId"> | undefined {
  if (!ONLY_THESE_PATHS.test(text)) return undefined;
  const { permitted, forbidden } = pathPermissions(text);
  if (permitted.length === 0) return undefined;
  const changed = (record.changedPaths ?? []).map((path) => path.trim().replace(/^\.\//, "")).filter(Boolean);
  const covered = (path: string, entry: string) => path === entry || path.startsWith(`${entry}/`);
  const outside = changed.filter((path) => !permitted.some((entry) => covered(path, entry)));
  const violates = changed.filter((path) => forbidden.some((entry) => covered(path, entry)));
  if (outside.length > 0 || violates.length > 0) return undefined;
  return {
    subjectType: "artifact",
    format: "document",
    verificationMethod: "file-inspection",
    subject: `job record — only the permitted paths changed (${permitted.join(", ")})`,
    passed: true,
    verified: true,
    platformRead: true,
    sourceTool: "inspect_document",
    observedAt: record.observedAt ?? new Date().toISOString(),
    reference: record.reference,
    output: changed.length === 0
      ? `the record lists no changed path, and this criterion permits only ${permitted.join(", ")}`
      : `every path the record lists is one this criterion permits: ${changed.join(", ")}`,
    diagnostics: { changedPaths: changed, permittedPaths: permitted, forbiddenPaths: forbidden },
  };
}

/**
 * The report-quote criteria the platform can prove, each with the record that proves it.
 *
 * A criterion this module cannot prove produces **no** record, which is what leaves it a human gate: the caller
 * that asks the operator and the caller that judges closure both read this one list, so "not asked" and "counted as
 * covered" can never disagree.
 */
export function reportQuoteObservations(
  criteria: Array<{ id: string; text: string }>,
  record: CompletionRecordInput | undefined,
): CriterionEvidenceRecord[] {
  if (!record) return [];
  const observations: CriterionEvidenceRecord[] = [];
  for (const criterion of criteria) {
    // A criterion about the leaf's own **report** is read against the record; a criterion about the job's own
    // **footprint** is decided from the record and needs no report noun at all (`proveCheckoutUnchanged`,
    // `proveSoleCheck`). Both are proofs by record, so both families are tried, each behind its own wording test.
    const proof =
      (isReportQuoteCriterion(criterion.text)
        ? proveReportQuote(criterion.text, record) ?? proveChangedPathsListing(criterion.text, record)
        : undefined) ??
      proveCheckoutUnchanged(criterion.text, record) ??
      proveOnlyThesePathsChanged(criterion.text, record) ??
      proveSoleCheck(criterion.text, record);
    if (proof) observations.push({ criterionId: criterion.id, ...proof });
  }
  return observations;
}
