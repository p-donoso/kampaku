/**
 * @module tools/mutation-outcome
 * Verification logic assessing whether code modifications or required deliverables were produced.
 */

/** Error code indicating all file mutation attempts failed */
export const WORKER_INCOMPLETE_MUTATIONS_CODE = "WORKER_INCOMPLETE_MUTATIONS";

/** Error code indicating no deliverables or file writes were performed */
export const WORKER_NO_DELIVERABLES_CODE = "WORKER_NO_DELIVERABLES";

/**
 * Checks if a tool name corresponds to a file mutation action.
 *
 * @param name - Tool name.
 * @returns True if the tool modifies the filesystem.
 */
export function isMutationTool(name: string): boolean {
  return name === "write_file" || name === "replace_in_file";
}

/**
 * Parses tool output JSON to determine if a mutation succeeded.
 *
 * @param content - Tool output string.
 * @returns Boolean if `ok` field is present, otherwise undefined.
 */
export function parseToolMutationOk(content: string): boolean | undefined {
  try {
    const parsed = JSON.parse(content) as { ok?: unknown };
    if (typeof parsed.ok === "boolean") return parsed.ok;
  } catch {
    // Non-JSON tool output (list_files, read_file, etc.).
  }
  return undefined;
}

/**
 * Resolves whether the job strictly requires deliverables (defaults to true).
 */
export function resolveRequiresDeliverables(input: { requiresDeliverables?: boolean }): boolean {
  return input.requiresDeliverables !== false;
}

/**
 * Determines whether a job failed because all attempted mutations failed without any success.
 */
export function shouldFailIncompleteMutations(failedMutations: number, successfulMutations: number): boolean {
  return failedMutations > 0 && successfulMutations === 0;
}

/**
 * Determines whether a job failed because file deliverables were required but none were written.
 */
export function shouldFailMissingDeliverables(
  requiresDeliverables: boolean,
  successfulMutations: number,
  declaredDeliverables: readonly string[] = [],
): boolean {
  return requiresDeliverables && successfulMutations === 0 && declaredDeliverables.length === 0;
}

/**
 * Failure result indicating why worker completion criteria were not met.
 */
export type WorkerCompletionFailure = {
  code: typeof WORKER_INCOMPLETE_MUTATIONS_CODE | typeof WORKER_NO_DELIVERABLES_CODE;
  message: string;
};

/**
 * Evaluates whether the worker successfully completed required deliverable mutations.
 *
 * @param input - Mutation counts and requirement settings.
 * @returns `WorkerCompletionFailure` error descriptor or undefined if satisfied.
 */
export function evaluateWorkerCompletion(input: {
  requiresDeliverables?: boolean;
  failedMutations: number;
  successfulMutations: number;
  /**
   * Write attempts the boundary **refused**, with the sentence it refused them in.
   *
   * A refusal is a correction for the model's loop and an attempt for the record, and the two were conflated:
   * leaf `8559c90f` attempted both of its deliverables eleven times, was refused each time with the path and the
   * rule, and was reported as *"finished without writing or updating any files"* with `failedMutations: 0`
   * (suite 19 run `s19r22`, F-155). The operator's one sentence said the leaf had not tried.
   */
  policyRefusals?: readonly string[];
  /**
   * Declared deliverable paths Core found **already on disk** at dispatch.
   *
   * A retry of a leaf whose first job landed the file and whose closure refused it can finish without writing
   * anything: the deliverable is there. Measured 2026-12-11 on suite 19's `s19m40`: job `180087c2` wrote
   * `orders.test.js`, the closure refused it on a wrong plan path, and the retry `e9122103` failed
   * `WORKER_NO_DELIVERABLES` for writing nothing (BOARD F-261). An existing declared deliverable is not silence.
   */
  declaredDeliverables?: readonly string[];
}): WorkerCompletionFailure | undefined {
  const refusals = input.policyRefusals ?? [];
  /**
   * **A refusal only fails a job that was asked to write.**
   *
   * The counting above answers *"did the leaf try?"* for a leaf that owes a file. It also answered it for a leaf that
   * owes none, and there the answer is not a failure — it is the boundary doing its job on a job that should never have
   * tried. Measured 2026-12-08 on suite 21's tenth run (`s21r10`): the repro leaf's own text reads *"Do not modify any
   * files"* and its criteria close with *"No files are modified"*, so Core read it correctly — `readOnly: true`,
   * `requiresDeliverables: false` — and the write boundary refused the one write the job attempted (its own checkout's
   * absolute path). The job then died `WORKER_INCOMPLETE_MUTATIONS` **on a leaf that was never allowed to write**, two
   * dispatches in a row; each failure opened a blocker, each blocker opened a triage item, and one gate on the triage
   * stopped the whole run three steps short of the fix (BOARD F-200). A read-only job that records its evidence in its
   * summary has done exactly what it was asked.
   *
   * The read-only direction keeps its own guard elsewhere: `assertJobMayWrite` refuses the write before it happens, and
   * the refusal is in the record either way — the ledger keeps `policyRefusals` beside the outcome, so the operator
   * still reads that the job tried.
   */
  if (resolveRequiresDeliverables(input) && input.successfulMutations === 0 && refusals.length > 0) {
    return {
      code: WORKER_INCOMPLETE_MUTATIONS_CODE,
      message:
        `${refusals.length} write(s) were attempted and refused by the work item's own rules, so nothing landed — ` +
        `${refusals.slice(0, 3).join(" ")} The leaf did not fail to write; it was not allowed to, and the plan has ` +
        `to change rather than the dispatch be repeated.`,
    };
  }

  if (shouldFailIncompleteMutations(input.failedMutations, input.successfulMutations)) {
    return {
      code: WORKER_INCOMPLETE_MUTATIONS_CODE,
      message: "All file write/replace attempts failed; the task was not completed in the repository.",
    };
  }

  if (shouldFailMissingDeliverables(resolveRequiresDeliverables(input), input.successfulMutations, input.declaredDeliverables ?? [])) {
    return {
      code: WORKER_NO_DELIVERABLES_CODE,
      message: "The task finished without writing or updating any files in the repository.",
    };
  }

  return undefined;
}
