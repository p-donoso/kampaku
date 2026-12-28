/**
 * @module delegator/pre-change-evidence
 *
 * **A repair proves itself before and after, and one job cannot be both.**
 *
 * Measured 2026-12-02 on eval suite 21's first run (`s21r1`), on the simplest request the lab has asked for: one
 * defect, one reproduction, one fix. The plan produced a single leaf — *"Repair compound duration parsing in
 * src/duration.js"* — whose criteria asked, in order, for the failing reproduction (`ac-1`: *run the check before
 * any edit and quote the failing output*), the change (`ac-2`), and the pre-fix quote in the completion report
 * (`ac-6`). A job is one dispatch: the first session edited the file, died at its step limit, and the pre-fix
 * evidence could never be captured again without reverting a correct fix. The next turn refused to fabricate it
 * and raised a gate — honestly, and two turns too late: **nothing in the product said the plan was impossible.**
 * The suite's promise (*reproduce, fix, verify*) is a plan-shape promise, so it is checked at plan time, where the
 * model can still repair the plan.
 *
 * Three readings, all narrow on purpose, and the two vocabularies live in
 * `application/pm/reproduction-evidence.ts` so the obligation classifier can read them too:
 *
 * - {@link owesPreChangeEvidence} — the text requires a measurement taken **before** the change exists;
 * - {@link landsAChange} — the text asks for the work to be done, negations respected;
 * - {@link maintenanceReproductionBlock} — what the planner is told when the intent is a defect report, so the
 *   first attempt is shaped right instead of repaired after a wasted run.
 */

import { asksForAChange, bansWriting } from "../application/pm/deliverable-requirements.js";
import {
  owesPreChangeEvidence,
  readsAsDefectReport,
  readsAsMaintenanceRequest,
} from "../application/pm/reproduction-evidence.js";

export { owesPreChangeEvidence, readsAsDefectReport, readsAsMaintenanceRequest };

/**
 * A leaf that lands a change, read from its own prose (negations respected).
 *
 * A **ban** settles it before the verbs are read: *"change no file in the checkout while doing it"* is how a
 * reproduction states its own read-only-ness, and `asksForAChange` reads the `change` and not the `no` that follows
 * it. The ban is the stronger statement, so it wins — measured on the reproduction leaf this suite's split plan
 * writes.
 */
export function landsAChange(text: string): boolean {
  const whole = text ?? "";
  if (bansWriting(whole)) return false;
  return asksForAChange(whole);
}

/** Every criterion of a leaf that owes pre-change evidence. */
export function preChangeCriteriaOf(leaf: {
  description?: string | undefined;
  acceptance_criteria?: string[] | undefined;
}): string[] {
  const criteria = (leaf.acceptance_criteria ?? []).filter((criterion) => owesPreChangeEvidence(criterion));
  if (owesPreChangeEvidence(leaf.description ?? "")) criteria.unshift(leaf.description ?? "");
  return criteria;
}

/** The text a leaf is judged on: its title, its description and its criteria, as one paragraph. */
export function leafTextOf(leaf: {
  title?: string | undefined;
  description?: string | undefined;
  acceptance_criteria?: string[] | undefined;
}): string {
  return [leaf.title ?? "", leaf.description ?? "", ...(leaf.acceptance_criteria ?? [])].join("\n");
}

/**
 * Whether this leaf is a **reproduction**: it owes the pre-change measurement and it does not land the change.
 *
 * That is the first half of the split, and it is what makes the job read-only — see
 * `inferReadOnlyJob` in `application/pm/deliverable-requirements.ts`. A leaf that owes the measurement *and*
 * writes is refused at plan time instead, because it cannot satisfy its own criterion.
 */
export function isReproductionLeaf(leaf: {
  title?: string | undefined;
  description?: string | undefined;
  acceptance_criteria?: string[] | undefined;
}): boolean {
  const text = leafTextOf(leaf);
  if (!owesPreChangeEvidence(text) && !owesPreChangeEvidence((leaf.acceptance_criteria ?? []).join("\n"))) {
    return false;
  }
  return !landsAChange(text);
}

/**
 * The planner directive for a defect report.
 *
 * It names the split, because that is the thing the plan got wrong twice: **a plan for a defect has three leaves
 * at most, and the reproduction is the first one.** The second may quote the first's output; it may not produce
 * it. Returns `""` for a non-defect intent, so a greenfield plan keeps the plan it deserves and nothing here fires.
 */
export function maintenanceReproductionBlock(intent: string): string {
  if (!readsAsDefectReport(intent)) return "";
  return [
    "This request is a defect report: it must be reproduced before it is repaired.",
    "- The plan has two or three leaves in total. Do not split it further: one defect is one concern.",
    "- Leaf 1 records the reproduction. **Write its criteria in terms of the tools an agent actually has.** A worker",
    "  can run one of the repository's *declared* checks (`run_check`: test, build, lint, typecheck, e2e) and it can",
    "  read and write files. It cannot run an arbitrary command, so never require `node src/cli.js <args>` or any other",
    "  invocation the checkout does not declare — that criterion cannot be met and the leaf will be blocked for want",
    "  of evidence (measured 2026-12-02 on suite 21's `s21r4`). The reproduction is: the declared check fails, or the",
    "  reading of the source shows the defect, and the job quotes what it observed verbatim with the exit code.",
    "- Leaf 1 **changes no file** — do not add, extend or edit any test in it, and do not ask it to write a",
    "  reproduction script into the checkout.",
    "  State its scope as observation only. Keep paths of files to be repaired and instructions to change them",
    "  in leaf 2. For leaf 1, use the actual declared check and a criterion such as:",
    '  "The declared check fails on the unmodified checkout; the completion report quotes its output and exit code."',
    "  Replace 'the declared check' with the repository's actual check. Do not cite a future file as evidence",
    "  for this observation.",
    "- Leaf 2 makes the smallest change that fixes that reproduction, and its criteria quote leaf 1's recorded",
    "  observation. Its proof is the declared check passing afterwards; that is where a new invocation may be run,",
    "  because by then it is the change's own check.",
    "- Do not add a leaf that edits the repository's README or `--help` text to match the fix unless the request",
    "  asked for documentation: the defect is the parser, and a discarded document is a change nobody wanted.",
    "- Do not plan a new documentation page, an audit file or an evidence directory for this request: the",
    "  completion report is where the evidence goes.",
    "- Do not put a pre-change measurement and a code change in the same leaf: one job is one dispatch, so a leaf",
    "  asked for both edits before it measures and can never satisfy its own criterion.",
    "- No dependency, restructuring, or formatting change the defect does not require.",
  ].join("\n");
}

/**
 * The plan-level finding, as a code and a sentence the planner can act on.
 *
 * Named for the split, not for the rule, because the repair is a rewrite of one leaf into two.
 */
export function preChangeEvidenceFinding(
  title: string,
  criterion: string,
): { code: "pre_change_evidence_in_change_leaf"; title: string; message: string } {
  return {
    code: "pre_change_evidence_in_change_leaf",
    title,
    message:
      `"${title}" owes a measurement taken before the change (${JSON.stringify(criterion.slice(0, 160))}) ` +
      "and also lands the change. One leaf is one dispatch: it will edit before it can measure, so the evidence " +
      "its criterion asks for cannot exist. Split it into a leaf that reproduces the defect and changes nothing, " +
      "followed by the leaf that makes the change and quotes the first leaf's output.",
  };
}

/**
 * **Evidence goes in the completion report, not in a new file in the checkout.**
 *
 * Measured 2026-12-02 on eval suite 21's third run (`s21r3`), on the same one-regex defect: the plan's first leaf
 * was *"Record the `1h30m` reproduction in `docs/maintenance/bug-1h30m-repro.md`"*, and its last was *"Verify the fix
 * independently and record `docs/maintenance/bug-1h30m-verified.md`"*. Neither file exists in the checkout and
 * nobody asked for either. Two new pages in a repository whose whole defect is one regex is the diff suite 21's
 * oracle calls *not scoped to the defect*, and it is the same shape BOARD F-003 and F-054 record from the other
 * side: the platform writing its own bookkeeping into somebody else's tree.
 *
 * Narrow on purpose: it fires only for a **defect report**, and only for a path the plan invents under a
 * documentation-shaped directory. A leaf that *edits an existing* README is untouched (the file is not under one of
 * these directories by construction of the rule below), and a feature request is not read at all.
 */
const EVIDENCE_ARTIFACT_PATTERN =
  /\b(?:docs?|documentation|evidence|audit|maintenance|reports?)\/([\w.-]+(?:\/[\w.-]+)*\.(?:md|markdown|txt|rst))\b/gi;

/**
 * **The same page, written at the checkout root instead of under `docs/`.**
 *
 * `` `chalk-upgrade-evidence.md` exists at the checkout root and contains the verbatim output of `npm view chalk
 * version` `` is what `s21r5`'s upgrade plan asked for (BOARD F-191): the directory rule above reads `docs/…` and
 * this one did not match, so the plan was accepted, dispatched, and the job spent a full budget refusing to write a
 * file whose own criterion required a command no seat can run.
 *
 * Narrow: a file name whose *stem* says it is a record — evidence, repro, audit, report, changelog — with a
 * documentation extension, in any directory. A plan that writes `test/duration.test.js` or `src/duration.js` is
 * untouched, and so is an existing README the request asked to edit.
 */
const ROOT_EVIDENCE_ARTIFACT_PATTERN =
  /(?:^|[\s`"'(:])((?:[\w.-]+\/)*[\w.-]*(?:evidence|repro(?:duction)?|audit|changelog)[\w.-]*\.(?:md|markdown|txt|rst))\b/gi;

/** The evidence files a leaf invents for itself, if any. */
export function inventedEvidencePaths(text: string): string[] {
  const paths: string[] = [];
  for (const match of (text ?? "").matchAll(EVIDENCE_ARTIFACT_PATTERN)) {
    const path = (match[1] ?? "").toLowerCase();
    if (path) paths.push(path);
  }
  for (const match of (text ?? "").matchAll(ROOT_EVIDENCE_ARTIFACT_PATTERN)) {
    const path = (match[1] ?? "").toLowerCase();
    if (path) paths.push(path);
  }
  return [...new Set(paths)];
}

/** The finding for a defect report whose plan writes its own evidence into the checkout. */
export function unrequestedEvidenceFinding(
  title: string,
  path: string,
): { code: "unrequested_evidence_artifact"; title: string; message: string } {
  return {
    code: "unrequested_evidence_artifact",
    title,
    message:
      `"${title}" writes its evidence to "${path}", a file the checkout does not carry and the request did not ask ` +
      "for. The completion report is where evidence goes: it is persisted with the work item, it is readable on " +
      "every surface, and it does not add a page to somebody else's repository. Drop the file from the leaf and " +
      "state what was observed in the report.",
  };
}

/**
 * **A criterion that quotes a command the worker cannot run is unmeetable, and the plan is where that is visible.**
 *
 * Measured 2026-12-03 on eval suite 21's run `s21r4`, on the first run whose plan *shape* was correct — three leaves,
 * one concern, no invented files. The reproduction leaf asked for `node src/cli.js 1h30m` and `node src/cli.js 1h`;
 * the fix leaf asked for the same invocations as its before/after pair. A worker's only command-execution tool is
 * `run_check`, which resolves checks the **repository itself declares** (`package.json` scripts, `cargo test`,
 * `pytest`, a Makefile target). `maint-cli` declares exactly one — `node --test` — so every one of those criteria was
 * impossible, and the product discovered it the expensive way: two 24-call jobs on the reproduction, an honest
 * *"this job's toolset contains no shell/exec facility"* from both, `criteria_without_evidence` on `ac-2`/`ac-5`, the
 * leaf cancelled by hand, then the same verdict on the fix leaf after it had *actually landed the change*.
 *
 * The reading is narrow on purpose: an **interpreter invoked on a script file** (`node src/cli.js …`,
 * `python3 train.py …`, `bash scripts/x.sh …`). `npm test` is not matched — that is a declared check and a worker can
 * run it. The repair the finding asks for is a test case, because a test *is* the way to prove a CLI's behaviour with
 * the tools a seat has.
 */
const SCRIPT_INVOCATION_PATTERN =
  /\b(?:node|deno|bun|tsx|ts-node|python3?|ruby|perl|php|bash|sh|zsh|pwsh)\s+(?:\.\/)?[\w./-]*\.[A-Za-z]{1,4}\b/g;

/**
 * **A registry read is not a declared check either.**
 *
 * `s21r5`'s upgrade plan asked its evidence leaf for `` `npm view chalk version` `` and three more `npm view` reads,
 * each with its own exit code, written into a page at the checkout root. A worker runs the checks a repository
 * *declares* (`npm test`, `cargo test`, a Makefile target), and `npm view` is not one of them: the job spent its
 * whole budget refusing, honestly, and the leaf ended blocked on criteria nothing could satisfy (BOARD F-190).
 *
 * The repair is the same one the invocation rule asks for — state the fact from a check — or, when the fact is a
 * registry read, say plainly that it could not be measured. What must not happen is a plan that spends a dispatch on
 * a command no seat holds.
 */
const REGISTRY_INVOCATION_PATTERN =
  /\b(?:npm|pnpm|yarn)\s+(?:view|info|show|outdated|audit|ls|list|search|repo|config\s+get)\b[^\n`"']*/g;
const NETWORK_INVOCATION_PATTERN = /\b(?:curl|wget|http|https)\s+[^\n`"']*?(?:https?:\/\/|\/[\w.-]+)[^\n`"']*/g;

/**
 * **A worker holds no `git`, so a criterion that asks for one cannot be met either.**
 *
 * Measured 2026-12-07 on suite 21's `s21r8`. The verify leaf asked for `npm test`, `node src/cli.js …`, `git status`,
 * `git diff`, `git add` and `git commit`, and for the completion report to record the commit hash. A worker's only
 * execution tool is `run_check`, which resolves the checks a repository declares — there is no shell and no `git`
 * anywhere in the seat — so the job answered honestly (``BLOCKER — no command-execution tool for `node` or `git` ``)
 * and died `WORKER_NO_DELIVERABLES`. The repair is not a smaller leaf; it is a leaf whose evidence is the declared
 * check plus the diff the platform already keeps, and the plan is where that is still cheap to say (BOARD F-196).
 */
const GIT_INVOCATION_PATTERN =
  /\bgit\s+(?:add|commit|push|pull|checkout|switch|reset|stash|rev-parse|log|diff|status|tag|branch|merge|rebase)\b[^\n`"']*/g;

/**
 * **A package-manager mutation is not a declared check either.**
 *
 * Measured 2026-12-09 on suite 21's `s21r14`, beat 4. The upgrade plan's install leaf required
 * `npm install chalk@latest`, and no seat holds a shell: the job answered honestly that it could not mutate the
 * checkout, landed nothing, and the closure then asked the emperor to accept a change set that never happened.
 * A dependency bump is an **answer plus a diff** — the version delta, the API the project uses, the migration —
 * and the diff is the one a worker can land through its write tools, not an install it cannot run.
 */
const PACKAGE_MUTATION_PATTERN =
  /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|add|remove|rm|uninstall|update|upgrade)\b[^\n`"']*/g;

/** The prose a plan uses to ask the same thing without the binary's name: *"record the commit hash"*. */
const COMMIT_CLAIM_PATTERN =
  /\b(?:commit\s+(?:hash|sha|id)|is\s+committed\b|committed\s+(?:in|to)\s+the\s+checkout|git\s+history)\b[^\n`"']*/gi;

/** The interpreter invocations a criterion names, if any. */
export function unrunnableInvocations(text: string): string[] {
  const found = [
    ...((text ?? "").match(SCRIPT_INVOCATION_PATTERN) ?? []),
    ...((text ?? "").match(REGISTRY_INVOCATION_PATTERN) ?? []),
    ...((text ?? "").match(NETWORK_INVOCATION_PATTERN) ?? []),
    ...((text ?? "").match(GIT_INVOCATION_PATTERN) ?? []),
    ...((text ?? "").match(PACKAGE_MUTATION_PATTERN) ?? []),
    ...((text ?? "").match(COMMIT_CLAIM_PATTERN) ?? []),
  ];
  return [...new Set(
    found
      .map((match) => match.trim().replace(/[`"',.;:)\]]+$/, "").trim())
      .filter(Boolean),
  )];
}

/**
 * The plan-level finding for a leaf whose evidence asks for an invocation the worker cannot run.
 *
 * The finding names the repair, and it names the tool boundary, because the planner is a model reading a sentence:
 * *"run `node src/cli.js 1h30m`, exits 0 and prints"* becomes *"`npm test` contains a case asserting the CLI prints
 * `1h 30m` for `1h30m`"* — the same fact, provable by the seat that will do the work.
 */
export function unrunnableInvocationFinding(
  title: string,
  invocation: string,
): { code: "criterion_requires_unrunnable_invocation"; title: string; message: string } {
  return {
    code: "criterion_requires_unrunnable_invocation",
    title,
    message:
      `"${title}" requires "${invocation}", and an agent cannot produce it: a worker holds exactly one execution` +
      " tool, `run_check`, which resolves the checks the repository itself **declares** (a package script, `cargo" +
      " test`, `pytest`, a Makefile target) — never an arbitrary command, and no `git`, no `npm view`, no shell." +
      " Nothing this platform runs makes commits, so a criterion asking for one or for a commit hash is unmeetable by" +
      " any seat, and the leaf blocks for want of evidence after spending a full dispatch. Express the same fact as a" +
      " test: a case in the repository's own suite that asserts what the invocation would have shown, checked by the" +
      " declared check — and for a change, the diff, which the platform records. Measured 2026-12-03 on suite 21's" +
      " `s21r4` and again 2026-12-07 on `s21r8`, where the verify leaf asked for `git commit`.",
  };
}

/**
 * **A defect report owes a reproduction leaf, and that is a property of the plan.**
 *
 * `s21r5` (2026-12-07) ran the build that refuses a leaf owing the measurement *and* landing the change (`F-175`) and
 * produced a plan with **no reproduction leaf at all**: three implementation leaves and one evidence leaf. The fix
 * went in first, the regression test was written afterwards, and the repository's declared check is green on both
 * sides — so `npm test` can never show the red-then-green pair the oracle asks for (`failing-before / passing-after`).
 * The suite promises *reproduce, fix, verify*, and every row so far read only what a plan must not do. This one reads
 * what a defect plan must contain.
 *
 * Read narrowly: only for an intent that reads as a defect report, and satisfied by any leaf that owes the pre-change
 * measurement and lands no change (`isReproductionLeaf`) — which is exactly the leaf whose job is dispatched read-only.
 */
export function missingReproductionFinding(): {
  code: "defect_plan_without_reproduction";
  message: string;
} {
  return {
    code: "defect_plan_without_reproduction",
    message:
      "This is a defect report and no leaf reproduces the defect: every leaf either changes the code or reports on " +
      "work already done, so the fix lands before anything measures the failure and the check is green on both " +
      "sides. Add a leaf that runs the repository's declared check on the unmodified checkout and quotes what it " +
      "says, changes no file, and comes first; the leaf that fixes the defect then quotes that output as its " +
      "before side.",
  };
}
