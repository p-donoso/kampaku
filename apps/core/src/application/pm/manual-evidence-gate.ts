/**
 * @module application/pm/manual-evidence-gate
 *
 * The missing half of the manual-evidence workflow: the product knew how to **record** a human decision
 * about an acceptance criterion and never asked for one.
 *
 * Why this module exists. `evidence-review.ts` has a complete manual-review model — a request journal
 * entry, a resolve entry, and `manualReviewEvidence` turning an accepted review into an evidence record —
 * and nothing in the product called either end of it. Measured 2026-09-30 on suite 08's fourth run: the
 * leaf's criteria were routed by the plan to `request_review` (some genuinely a judgement, some a command
 * the router did not recognise), the worker finished with the checks and both files it wrote observed, and
 * the closure gate refused the item with *"Acceptance criteria without evidence: ac-4."* The operator was
 * shown no gate, because none was opened, and the only evidence that could satisfy the criterion was one
 * no surface could produce (BOARD F-082). A criterion that needs a person is not a defect; asking nobody
 * for it is, and it deadlocks the leaf: `blocked` is retryable, so the failure mode was to run the same job
 * again and be refused in the same way.
 *
 * What this does. When a job that did its work is refused **only because a human decision is missing**, the
 * item is turned into a request the operator can actually answer: a review is recorded in the journal and a
 * required single-choice question reaches the emperor, with the criterion quoted. The answer is the
 * decision — accepted closes it, rejected keeps it blocked and says so — and no tool observation can
 * produce either, which is the property that makes a judgement a judgement.
 *
 * Two deliberate limits:
 *
 * - Only criteria the plan's own router sends to `request_review` are gated. A criterion routed to a tool
 *   is decided by that tool; offering a person the option to accept it would let a gate pass over a failed
 *   check.
 * - One gate per criterion per work item, ever. The question id is derived from both, and `askEmperor`
 *   refuses to mint a second gate for an id it already recorded, so a job that is retried four times raises
 *   one decision, not four (the defect [F-049] recorded for restated questions).
 */

import type { AgentQuestionRecord, QuestionStore } from "../../persistence/question-store.js";
import type { JournalStore } from "../../persistence/journal-store.js";
import type { WorkItemRecord } from "../../persistence/pm-store.js";
import { parseCriterionChecks } from "./criterion-checks.js";
import { completionRecordFromJournal, reportQuoteObservations } from "./report-quote.js";
import {
  listManualEvidenceReviews,
  requestManualEvidenceReview,
  resolveManualEvidenceReview,
  summarizeManualReviews,
  type ManualEvidenceReview,
} from "./evidence-review.js";
import { identifyAcceptanceCriteria } from "./acceptance-criteria.js";
import { KAMPAKU_AGENT_ID } from "../../agents/definitions.js";

/** Marker that makes a gate recognisably ours when its answer comes back. */
const QUESTION_ID_PREFIX = "manual-evidence";

/** The two decisions a criterion gate offers, as the operator's own words. */
export const ACCEPT_OPTION = "Accepted — the criterion is met";
export const REJECT_OPTION = "Rejected — the criterion is not met";

export interface ManualCriterionRef {
  criterionId: string;
  text: string;
}

/**
 * The question id a criterion's gate carries.
 *
 * Stable across retries of the same leaf, and unique per criterion, because it is what makes the gate
 * idempotent: `askEmperor` returns the existing record for an id it has already seen, so a leaf that is
 * retried four times raises one decision rather than four.
 */
export function manualEvidenceQuestionId(workItemId: string, criterionId: string): string {
  return `${QUESTION_ID_PREFIX}:${workItemId}:${criterionId}`;
}

/**
 * The criteria of a work item that need a human decision and have none yet.
 *
 * A criterion is included when the plan's router sends it to `request_review` (so no tool can decide it)
 * and no review of any outcome is on record for it. A criterion already reviewed is left alone, including
 * a rejected one: re-asking a decision the operator has taken is the loop [F-049] is about, and a
 * rejection has to be visible as a rejection — see `manualEvidenceBlockDetail`.
 */
export function manualCriteriaAwaitingDecision(
  workItem: Pick<WorkItemRecord, "id" | "acceptanceCriteria">,
  journalStore?: JournalStore,
  /**
   * Criteria the closure gate refused for want of evidence, whatever the router called them.
   *
   * The router reads a criterion's *wording* to decide who can answer it, and the closure gate reads its own
   * coverage. Where the two disagree, the leaf is unclosable by any surface: the refusal names the criterion, and no
   * question is ever raised for it, so the only way through is a blind `projects closure <id> --criterion <ac-N>`.
   * Measured 2026-12-07 on suite 21's `s21r5`: `ac-1` ("`src/duration.js` contains the compound-aware scan and no
   * longer dispatches solely through the three anchored regexes") was routed as an artifact criterion, so
   * `platformArtifactObservations` declined it — presence only, never content — and no review was opened, while the
   * refusal read `criteria_without_evidence: ac-1` (BOARD F-187).
   *
   * So the refusal's own list is an input. A criterion the gate refused and the platform cannot prove is exactly the
   * decision the operator owes, and it is asked like any other.
   */
  refusedCriterionIds: string[] = [],
): ManualCriterionRef[] {
  const criteria = identifyAcceptanceCriteria(workItem.acceptanceCriteria ?? []);
  if (criteria.length === 0) return [];

  const manual = parseCriterionChecks(criteria).filter((check) => check.kind === "manual");
  const asked = [...manual];
  const askedIds = new Set(manual.map((check) => check.criterionId));
  for (const criterionId of refusedCriterionIds) {
    if (askedIds.has(criterionId)) continue;
    const criterion = criteria.find((candidate) => candidate.id === criterionId);
    if (!criterion) continue;
    // Shaped like the router's own third answer (`request_review`) so every downstream reader treats it the same.
    asked.push({
      criterionId: criterion.id,
      kind: "manual",
      instruction: criterion.text,
      automated: false,
      verifier: "human",
    });
    askedIds.add(criterion.id);
  }
  if (asked.length === 0) return [];

  const reviewed = new Set(
    (journalStore ? listManualEvidenceReviews(journalStore, workItem.id) : []).map(
      (review) => review.criterionId,
    ),
  );

  // A criterion the platform can decide is not a decision the operator owes. The proof is the same list the
  // closure gate counts (`report-quote.ts`), so a criterion is never "not asked" and "missing" at once: a report
  // that quotes what the job recorded is an observation, and a report that does not is still a question.
  const proven = new Set(
    reportQuoteObservations(criteria, completionRecordFromJournal(journalStore, workItem.id)).map(
      (observation) => observation.criterionId,
    ),
  );

  return asked
    .filter((check) => !reviewed.has(check.criterionId) && !proven.has(check.criterionId))
    .map((check) => ({ criterionId: check.criterionId, text: check.instruction }));
}

/**
 * A sentence naming every decision that is still open or was refused, for the block the operator reads.
 *
 * A rejected review is a state the product has to be able to say out loud. Without this, a rejected
 * criterion produces the same `blocked` status as an unsatisfied one and the reason for the refusal is
 * only in the journal.
 */
export function manualEvidenceBlockDetail(
  journalStore: JournalStore | undefined,
  workItemId: string,
): string | undefined {
  if (!journalStore) return undefined;
  const { pending, rejected } = summarizeManualReviews(journalStore, workItemId);
  const parts: string[] = [];
  if (pending.length > 0) {
    parts.push(
      `awaiting the emperor's decision on ${pending.map((review) => review.criterionId).join(", ")}`,
    );
  }
  if (rejected.length > 0) {
    parts.push(
      `rejected by the emperor: ${rejected
        .map((review) => `${review.criterionId} (${review.reason ?? "no reason recorded"})`)
        .join("; ")}`,
    );
  }
  return parts.length > 0 ? ` Manual evidence ${parts.join("; ")}.` : undefined;
}

export interface OpenManualGatesInput {
  workItem: WorkItemRecord;
  journalStore?: JournalStore;
  questionStore?: QuestionStore;
  /** The seat the work belongs to; the gate is raised from it, as the item's own owner would. */
  askedByAgentId: string;
  /** Why the closure gate refused, quoted in the gate so the operator sees the refusal it answers. */
  reason?: string;
  /**
   * The criteria the refusal named. They are asked even when the router did not call them manual: a criterion the
   * gate counts as missing and the platform cannot prove is the operator's decision (BOARD F-187).
   */
  refusedCriterionIds?: string[];
  /** Whether the job this refusal is about touched any file — see `OpenManualGateForCriterionInput`. */
  jobLandedFiles?: readonly string[];
  /** Whether the job was forbidden to write — see `jobWasReadOnly` on a single gate. */
  jobWasReadOnly?: boolean;
  /** Whether a completion report is on record for the item. */
  jobReportPresent?: boolean;
}

export interface OpenManualGatesResult {
  criteria: string[];
  reviews: ManualEvidenceReview[];
  /** Every gate that is open for this work item, asked or already waiting. */
  questions: AgentQuestionRecord[];
  /** How many of them were asked by this call. */
  questionsCreated: number;
}

/**
 * Records a review and raises one required question for every criterion that needs a decision.
 *
 * The question is addressed to the emperor through the same store every other human gate uses, so it is
 * answerable in the web UI and from the CLI with no new surface — which is also what makes it a gate the
 * operator can actually close. Nothing here closes anything: an unanswered or rejected decision leaves the
 * item blocked, and `manualReviewEvidence` produces no evidence for either.
 */
/**
 * Opens the review **and the question** for one criterion that needs a human decision.
 *
 * Extracted so that the two callers — a job's refusal (`openManualEvidenceGates`, which asks about every
 * criterion that needs one) and an operator deciding a given criterion (`closure-discharge`) — raise the
 * *same* gate, with the same id and the same wording. Two askers would mean two ids for one decision, and
 * an answer to one of them would leave the other pending forever (BOARD F-088's second finding).
 *
 * Idempotent in both halves: `requestManualEvidenceReview` is only called when no review exists for the
 * criterion, and `askEmperor` returns the existing record for a question id it has already seen.
 */
export function openManualEvidenceGateForCriterion(input: {
  workItem: Pick<WorkItemRecord, "id" | "projectId" | "title">;
  criterion: ManualCriterionRef;
  journalStore: JournalStore;
  questionStore?: QuestionStore;
  askedByAgentId: string;
  /** Why the leaf is blocked, quoted in the gate so the operator sees the refusal it answers. */
  reason?: string;
  /**
   * Whether the job this gate is about touched **any** file.
   *
   * The gate offers two decisions and lists the recommended one first, and every operator surface renders the first
   * option as the recommended one. On a job that wrote nothing, recommending *"the criterion is met"* invites a
   * decision nobody can check against a diff: measured 2026-12-07 on suite 21's `s21r6`, where a leaf spent eleven
   * iterations being refused a frozen file, landed nothing, and the closure still offered acceptance as the
   * recommended answer. The recommendation follows the evidence: a job that landed nothing recommends rejection.
   */
  jobLandedFiles?: readonly string[];
  /**
   * Whether the job was **forbidden** to write. A leaf whose own criteria say *"no file in the checkout was created,
   * modified or deleted"* is dispatched read-only, and its empty change set is the criterion being met rather than a
   * sign the work was not done.
   */
  jobWasReadOnly?: boolean;
  /** Whether a completion report is on record — the only thing a criterion about what the report *states* can be read in. */
  jobReportPresent?: boolean;
}): { review: ManualEvidenceReview; question?: AgentQuestionRecord; questionCreated: boolean } {
  const { workItem, criterion } = input;
  // The **open** review for this criterion, not merely the newest one. A criterion whose gate was answered
  // once already has a review with an outcome, and a second decision on it — the operator's discharge the
  // refusal itself prints, `kampaku projects closure <id> --criterion ac-N --accept` — found no open review,
  // resolved nothing, and was still reported as recorded: measured 2026-10-02 on run `s08r10`'s data dir,
  // where `b7421984`'s `manual_review_rejected` on `ac-1`/`ac-3` could not be discharged by any operator
  // action and the container above it stayed blocked for it (BOARD F-089). A decision needs a review to land
  // on, so one is opened when the criterion has none open.
  const existing = listManualEvidenceReviews(input.journalStore, workItem.id).find(
    (review) => review.criterionId === criterion.criterionId && !review.outcome,
  );
  const review =
    existing ??
    requestManualEvidenceReview(input.journalStore, {
      projectId: workItem.projectId,
      workItemId: workItem.id,
      criterionId: criterion.criterionId,
      requestedByAgentId: input.askedByAgentId,
      reviewerAgentId: KAMPAKU_AGENT_ID,
      reason:
        input.reason ??
        `No tool can decide "${criterion.text}"; the emperor's decision is what closes it.`,
      evidence: criterion.text,
    });

  if (!input.questionStore) return { review, questionCreated: false };

  const questionId = manualEvidenceQuestionId(workItem.id, criterion.criterionId);
  // The recommended answer, and it is the one the run's evidence supports. A job that touched a file leaves something
  // to look at; a job that touched nothing leaves the operator's own inspection of the checkout, and recommending
  // acceptance there would be recommending a decision with nothing behind it (BOARD F-193).
  /**
   * **The recommendation follows why nothing landed, not only that nothing did.**
   *
   * F-193's rule — a job that landed nothing recommends rejection — is right for a leaf that was *allowed* to write and
   * wrote nothing. It is exactly wrong for a leaf that was **forbidden** to write: measured 2026-12-09 on suite 21's
   * `s21r11` and `s21r12`, where every read-only reproduction leaf's closing criteria are of the form *"the completion
   * report states …"*. The job succeeded, the report held the analysis line by line, the criteria were not provable by a
   * tool, and the gate recommended *"Rejected — the criterion is not met"* — which the loop took, twice, re-dispatching
   * work that was already done and, on the second run, poisoning the leaf into `cancelled` behind a high-risk gate.
   *
   * So: a report on record plus a leaf that could not write recommends **acceptance**; no report at all recommends
   * rejection, because there is nothing to read anywhere; and a leaf that could write and wrote nothing keeps F-193's
   * rejection (BOARD F-205).
   */
  const landedNothing = input.jobLandedFiles !== undefined && input.jobLandedFiles.length === 0;
  const landedNothingUnasked = landedNothing && input.jobWasReadOnly !== true;
  const recommendReject = input.jobReportPresent === false || landedNothingUnasked;
  const options = recommendReject ? [REJECT_OPTION, ACCEPT_OPTION] : [ACCEPT_OPTION, REJECT_OPTION];
  const tagged =
    "<kampaku-question>" +
    JSON.stringify({
      id: questionId,
      type: "single_choice",
      prompt: `Acceptance criterion ${criterion.criterionId} of "${workItem.title}" cannot be decided by any tool. Is it met?`,
      options,
      required: true,
    }) +
    "</kampaku-question>";

  const { question, created } = input.questionStore.askEmperor({
    askedByAgentId: input.askedByAgentId,
    question: tagged,
    questionId,
    projectId: workItem.projectId,
    workItemId: workItem.id,
    context: [
      `**Criterion ${criterion.criterionId}** — ${criterion.text}`,
      input.reason ? `The closure gate refused the work with: *${input.reason}*` : "",
      input.jobReportPresent === false
        ? "The job this gate is about left **no completion report**: there is nothing on record to read this criterion "
            + "in, so accepting would record a decision nothing supports."
        : landedNothingUnasked
          ? "The job this gate is about changed **no file**: there is no diff to read, so accepting would record a "
              + "decision nothing supports. Read the checkout yourself before choosing, and if the work was never "
              + "done, reject."
          : input.jobWasReadOnly === true && landedNothing
            ? "The job this gate is about was **read-only** — its own criteria forbid it to change anything — so the "
                + "empty change set is expected and is not a sign the work was skipped. The evidence to read is its "
                + "completion report, which is on record."
            : "",
      "A tool cannot witness this criterion, so the decision is the evidence. Accepting it records the "
        + "emperor's decision against the criterion and lets the leaf close; rejecting it keeps the leaf "
        + "blocked and is reported as a rejection, never as missing evidence.",
    ]
      .filter(Boolean)
      .join("\n\n"),
  });
  return { review, question, questionCreated: created };
}

export function openManualEvidenceGates(input: OpenManualGatesInput): OpenManualGatesResult {
  const empty: OpenManualGatesResult = { criteria: [], reviews: [], questions: [], questionsCreated: 0 };
  const criteria = manualCriteriaAwaitingDecision(
    input.workItem,
    input.journalStore,
    input.refusedCriterionIds,
  );
  if (criteria.length === 0 || !input.journalStore) return empty;

  const reviews = criteria.map(
    (criterion) =>
      openManualEvidenceGateForCriterion({
        workItem: input.workItem,
        criterion,
        journalStore: input.journalStore as JournalStore,
        askedByAgentId: input.askedByAgentId,
        reason: input.reason,
        jobLandedFiles: input.jobLandedFiles,
        jobWasReadOnly: input.jobWasReadOnly,
        jobReportPresent: input.jobReportPresent,
      }).review,
  );

  if (!input.questionStore) {
    return { criteria: criteria.map((c) => c.criterionId), reviews, questions: [], questionsCreated: 0 };
  }

  // One question per criterion, and every criterion gets one.
  //
  // Asking only about the first one looked tidier and was wrong: the first pass opened a review for *both*
  // an undecidable criterion and the next one, asked about the first, and then — because the second already
  // had a review — never asked about it at all. Measured 2026-09-30 on suite 08's fifth run: the operator
  // accepted `ac-3` through the web UI, the decision was recorded as `evidence_review_resolved: ac-3`, and
  // the leaf stayed blocked with **no question anywhere** for `ac-5`. A review nobody is asked about is the
  // same deadlock this module exists to remove, one criterion further along.
  const questions: AgentQuestionRecord[] = [];
  let questionsCreated = 0;
  for (const criterion of criteria) {
    const opened = openManualEvidenceGateForCriterion({
      workItem: input.workItem,
      criterion,
      journalStore: input.journalStore,
      questionStore: input.questionStore,
      askedByAgentId: input.askedByAgentId,
      reason: input.reason,
      jobLandedFiles: input.jobLandedFiles,
      jobWasReadOnly: input.jobWasReadOnly,
      jobReportPresent: input.jobReportPresent,
    });
    if (opened.question) questions.push(opened.question);
    if (opened.questionCreated) questionsCreated += 1;
  }

  return {
    criteria: criteria.map((criterion) => criterion.criterionId),
    reviews,
    questions,
    questionsCreated,
  };
}

/**
 * The work item and criterion a manual-evidence gate is about, read back out of the answered question.
 *
 * The reading is the inverse of the id `manualEvidenceQuestionId` writes, and it is what lets an answer
 * from any surface — the web card, the CLI, the HTTP route — resolve the review it was raised for without
 * a second store.
 */
export function parseManualEvidenceQuestion(
  questionText: string,
): { workItemId: string; criterionId: string } | undefined {
  const match = questionText.match(
    new RegExp(`"id"\\s*:\\s*"${QUESTION_ID_PREFIX}:([^:"]+):([^"]+)"`),
  );
  if (!match) return undefined;
  return { workItemId: match[1], criterionId: match[2] };
}

/**
 * Whether an answer to a criterion gate accepted it.
 *
 * Read from the operator's own words, because a decision the product infers from anything else is not a
 * decision. The gate offers the two options; an answer that matches neither — a free-text note in the
 * CLI — is read as an acceptance only when it does not refuse, and the text itself is recorded as the
 * reason either way.
 */
export function answerAcceptsCriterion(answer: string): boolean {
  const text = answer.trim();
  if (!text) return false;
  if (/^reject/i.test(text)) return false;
  if (/^accept/i.test(text)) return true;
  return !/\bnot met\b|\breject(?:ed)?\b|\bfalse\b/i.test(text);
}

export interface ResolveFromAnswerInput {
  journalStore?: JournalStore;
  questionText: string;
  answer: string;
  answeredByAgentId?: string;
  /** Used when the question record carries no work item, for example an answer routed by id alone. */
  workItemId?: string;
}

/**
 * Turns an answer to a criterion gate into a recorded human decision.
 *
 * Returns the reviews it resolved, so a caller knows whether the answer changed anything — an accepted
 * review is evidence that can close a leaf, and the caller is expected to re-evaluate closure once it has
 * been recorded rather than spend another job on the same work.
 */
export function resolveManualEvidenceFromAnswer(
  input: ResolveFromAnswerInput,
): ManualEvidenceReview[] {
  if (!input.journalStore) return [];
  const parsed = parseManualEvidenceQuestion(input.questionText);
  const workItemId = parsed?.workItemId ?? input.workItemId;
  if (!parsed || !workItemId) return [];

  const review = listManualEvidenceReviews(input.journalStore, workItemId).find(
    (candidate) => candidate.criterionId === parsed.criterionId && !candidate.outcome,
  );
  if (!review) return [];

  const projectId = reviewProjectId(input.journalStore, workItemId);
  if (!projectId) return [];

  const resolved = resolveManualEvidenceReview(input.journalStore, {
    projectId,
    workItemId,
    reviewId: review.reviewId,
    reviewerAgentId: input.answeredByAgentId ?? KAMPAKU_AGENT_ID,
    outcome: answerAcceptsCriterion(input.answer) ? "accepted" : "rejected",
    reason: input.answer.trim() || "Decision recorded without a note.",
  });
  return [resolved];
}

/** The project a work item belongs to, resolved from the journal entry that carried the request. */
function reviewProjectId(journalStore: JournalStore, workItemId: string): string | undefined {
  const [entry] = journalStore.listForWorkItem(workItemId, {
    kinds: ["evidence_review_requested"],
    limit: 1,
  });
  return entry?.projectId;
}
