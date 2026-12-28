/**
 * @module application/pm/baseline-checks
 *
 * **What was already red before this job ran.**
 *
 * A repair leaf is judged on two things: the checks it was told to make pass, and that it made nothing worse. The
 * second half needs a before, and without one the only rule available is *no red record at all* — which forbids a plan
 * with two independent defects from starting at all: the first repair records the aggregate runner red because the
 * other defect remains, so it cannot close, so nothing ever dispatches the second. Measured 2026-11-09 on suite 19 run
 * `s19r17`: L2 wrote the correct two-line fix, `checks/test_parse.py` went green, and the aggregate stayed red on
 * `checks/test_totals.py` — L3's defect — and L2 was refused `evidence_failed: test`. L3 was behind L2.
 *
 * So the baseline is the newest check record **already in the project's journal** when this job started, and a red
 * that was red then is not this item's doing. The platform does not invent it: if no job has recorded results, there is
 * no baseline and every red counts, exactly as before (`eval 14/24`, whose fixture records no baseline).
 *
 * The limitation, stated rather than hidden: two leaves dispatched concurrently would share a baseline and could
 * attribute a regression to the wrong one. The work-item ordering runs one leaf at a time.
 */

import type { JournalStore } from "../../persistence/journal-store.js";
import type { Store } from "../../persistence/store.js";

/**
 * The newest recorded check results and all changed paths reported by earlier jobs in this project, excluding
 * `currentJobId`.
 *
 * Ordered by the journal's own timestamps and read newest-first. Checks use the newest observation; changed paths
 * accumulate across prior jobs because a later audit can record checks without repeating earlier leaves' files.
 */
export interface BaselineObservation {
  /** The check records of the last job before this one, when it wrote any. */
  checkResults?: Record<string, unknown>;
  /** The subjects that were already **red** in that job's evidence. */
  failedSubjects: ReadonlySet<string>;
  changedPaths?: string[];
}

/** Prior jobs in this project as the before-picture of the repository. */
export function baselineBefore(
  ctx: { store: Store; journalStore?: JournalStore },
  projectId: string,
  currentJobId: string,
): BaselineObservation | undefined {
  const journalStore = ctx.journalStore;
  if (!journalStore) return undefined;

  const entries = journalStore.listByProject(projectId, {
    kinds: ["completion_report"],
    limit: 50,
  });
  const changedPaths = new Set<string>();
  let latestChecks: Record<string, unknown> | undefined;
  let latestFailedSubjects: Set<string> | undefined;
  for (const entry of entries) {
    if (entry.refType !== "job" || !entry.refId || entry.refId === currentJobId) continue;
    const output = ctx.store.getJobResult(entry.refId)?.output;
    if (!output || typeof output !== "object") continue;
    const shaped = output as Record<string, unknown>;
    if (Array.isArray(shaped.filesChanged)) {
      for (const path of shaped.filesChanged) {
        if (typeof path === "string") changedPaths.add(path);
      }
    }
    const recorded = shaped.checkResults;
    const evidence = shaped.evidence;
    const failedSubjects = new Set<string>();
    if (Array.isArray(evidence)) {
      for (const record of evidence as Array<Record<string, unknown>>) {
        if (record?.passed === false && typeof record.subject === "string") failedSubjects.add(record.subject);
      }
    }
    const hasChecks = recorded && typeof recorded === "object";
    if (!latestFailedSubjects && (hasChecks || failedSubjects.size > 0)) {
      latestChecks = hasChecks ? recorded as Record<string, unknown> : undefined;
      latestFailedSubjects = failedSubjects;
    }
  }
  if (!latestFailedSubjects && changedPaths.size === 0) return undefined;
  return {
    ...(latestChecks ? { checkResults: latestChecks } : {}),
    failedSubjects: latestFailedSubjects ?? new Set<string>(),
    ...(changedPaths.size > 0 ? { changedPaths: [...changedPaths] } : {}),
  };
}
