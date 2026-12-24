/**
 * @module application/pm/dispatch-repetition
 *
 * **The same leaf, the same reason, twice: stop and say so.**
 *
 * Measured 2026-12-02 on eval suite 21's run `s21r3`. One leaf — *"Record the operator-measured `1h30m` reproduction
 * verbatim"* — was dispatched four times (`f3aa586c`, `df505782`, `0c32f31f`, `180b8a66`). The first three
 * *succeeded* as jobs and the item never left `in_progress`: each dispatch wrote its record, the criterion it owed
 * could not be closed by that seat, and the front office answered by dispatching again. The plan behind it — the
 * actual fix — never started, because the plan's order will not advance past the head.
 *
 * The lab's own loop has this rule (*the same row failing for the same reason twice stops the loop*). The product had
 * no equivalent: `retryWorkItem` resets a blocked leaf and dispatches, `play` retries the head blocked task, and the
 * auto-advance re-enters the same leaf — none of them counts how many times this leaf has already been tried.
 *
 * Two readings, and only two, because a guard that fires on the wrong thing trades one stall for another:
 *
 * - a job that is **still in flight** is not a repetition — it may be the one that lands;
 * - a leaf whose latest job **landed and closed** is not a repetition either; the item is done.
 */

import type { JobRecord } from "../../persistence/store.js";

/** What a dispatch history says about trying this leaf once more. */
export interface RepetitionReading {
  /** Dispatches already spent on this leaf. */
  dispatches: number;
  /** Those that ended without the leaf closing: failed, expired, cancelled — or succeeded and changed nothing. */
  fruitless: number;
  /** Set when the next dispatch should be refused instead of queued. */
  stop?: { reason: string };
}

/** How many fruitless dispatches are tolerated before the leaf is blocked instead of retried. */
export const REPETITION_LIMIT = 2;

/** The work item a job was dispatched for, read from the durable input rather than from the item's pointer. */
export function jobWorkItemId(job: Pick<JobRecord, "input">): string | undefined {
  const context = job.input?.context;
  if (typeof context === "object" && context !== null) {
    const id = (context as Record<string, unknown>).workItemId;
    if (typeof id === "string" && id) return id;
  }
  const direct = job.input?.workItemId;
  return typeof direct === "string" && direct ? direct : undefined;
}

/**
 * Read the leaf's dispatch history.
 *
 * `inFlight` is deliberately the *whole* set of statuses that mean a job may still land, so a paused or leased job
 * also counts: refusing a dispatch while another is alive would be the guard firing on the wrong thing.
 */
export function readDispatchRepetition(input: {
  jobs: Array<Pick<JobRecord, "id" | "status" | "input">>;
  workItemId: string;
  /** Whether the leaf already closed. A closed leaf owes no dispatch at all, so nothing is a repetition. */
  closed: boolean;
  /**
   * The leaves this one was **cut from**, oldest last.
   *
   * A split answers a leaf that is too big by writing new leaves, and a new leaf has no history — so a failure could be
   * answered with a split and the count started again from zero, forever. Measured 2026-12-07 on suite 21's `s21r8`:
   * the verify leaf `c888776a` failed `WORKER_NO_DELIVERABLES`, the splitter cut it into two slices, a blocker triage
   * item was opened beside them, and the surviving slice ran the same work again — one failure, four items, and the
   * count never saw a repetition because every item was new (BOARD F-195). A slice inherits its ancestors' dispatches,
   * which is what makes the guard fire on the second turn instead of the fifth.
   */
  lineage?: readonly string[];
  /**
   * Whether this job ended because the model provider was unavailable (429/5xx).
   *
   * A provider outage tried nothing about the leaf, the plan or the seat: it is a named transient failure with a
   * retry decision (BOARD F-262), not a fruitless attempt that should lock the leaf out. Measured on suite 20's
   * `s20r42`: two 429 failures hit `REPETITION_LIMIT`.
   */
  providerFailed?: (jobId: string) => boolean;
  /**
   * The operator explicitly chose to retry this blocked leaf (`projects retry`): the guard's history is reported but
   * does not refuse the dispatch. Measured 2026-12-15 on suite 25's fresh `s25r43` beat 5: two failed jobs left
   * `svc-svc-001` blocked; after the operator installed Go and the lead updated the leaf's declared paths, `projects
   * retry` could not re-dispatch because the history counted the two earlier failures — there was no deliberate clear.
   */
  clearedByOperator?: boolean;
}): RepetitionReading {
  const lineage = new Set([input.workItemId, ...(input.lineage ?? [])]);
  const mine = input.jobs.filter((job) => {
    const id = jobWorkItemId(job);
    return id !== undefined && lineage.has(id);
  });
  const inFlight = mine.filter((job) => job.status === "queued" || job.status === "leased" || job.status === "running" || job.status === "paused");
  const ended = mine.filter((job) => !inFlight.includes(job));
  const fruitless = ended.filter(
    (job) =>
      (job.status === "failed" || job.status === "expired" || job.status === "cancelled") &&
      !(job.status === "failed" && input.providerFailed?.(job.id) === true),
  ).length;
  const succeeded = ended.filter((job) => job.status === "succeeded").length;
  // A job that succeeded while the leaf stayed open is the `s21r3` shape: it did what it was told and the leaf still
  // could not close. That is a fruitless dispatch even though the job reports success.
  const reading: RepetitionReading = {
    dispatches: mine.length,
    fruitless: fruitless + (input.closed ? 0 : succeeded),
  };
  if (reading.fruitless >= REPETITION_LIMIT && input.clearedByOperator !== true) {
    reading.stop = {
      reason:
        `This leaf has been dispatched ${reading.dispatches} time(s) and has not closed ` +
        `(${reading.fruitless} of them fruitless${succeeded > 0 ? `, ${succeeded} that succeeded without closing it` : ""}` +
        `${(input.lineage ?? []).length > 0 ? ", counting the leaf it was split from" : ""}). ` +
        "Dispatching again would spend another turn to reach the same answer, so nothing was queued. The leaf is now " +
        "blocked with this reason: decide whether its criterion needs a different seat, a different criterion, or the " +
        "operator's own answer, and clear the block deliberately.",
    };
  }
  return reading;
}
