/**
 * @module application/pm/checkout-status
 *
 * **What the checkout already held when a job started.**
 *
 * The closure reads `git status` to catch writes the job's own ledger missed (F-174: an interrupted job's writes were
 * invisible). That reading needs a before, or every pre-existing untracked path looks like the job's write — measured
 * 2026-12-10 on suite 13's `s13r20`, where a job that wrote only `src/textstats/words.py` was blocked
 * `files_changed_out_of_scope` for `tests/test_slow.py`, an operator fixture created before the plan and never
 * committed (BOARD F-254). The dispatch takes this snapshot and records it in the job input.
 */

import { spawnSync } from "node:child_process";

/**
 * The paths `git status` reports as changed or untracked in this checkout.
 *
 * `undefined` when git cannot answer (not a repository, git absent, the checkout unreadable). Absent is the honest
 * answer: a verdict about a checkout this process never read would be an invention.
 */
export function readCheckoutChangedPaths(checkoutPath: string | undefined): string[] | undefined {
  if (!checkoutPath) return undefined;
  const status = spawnSync(
    "git",
    ["-C", checkoutPath, "status", "--porcelain", "-z", "--untracked-files=all"],
    { encoding: "buffer", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 },
  );
  if (status.status !== 0 || status.error) return undefined;
  const records = status.stdout.toString("utf8").split("\0").filter(Boolean);
  const paths: string[] = [];
  for (let index = 0; index < records.length; index += 1) {
    const record = records[index]!;
    paths.push(record.slice(3));
    // A rename/copy record carries its source as the next NUL-separated entry.
    if (/[RC]/.test(record.slice(0, 2)) && records[index + 1]) paths.push(records[++index]!.slice(3));
  }
  return paths;
}
