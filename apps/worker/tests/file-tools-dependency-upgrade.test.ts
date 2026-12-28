import { describe, expect, it } from "vitest";
import { assertDependencySpecResolved, isPolicyRefusal } from "../src/tools/file-tools.js";

/**
 * **An upgrade names a version, or it is not an upgrade (BOARD F-197).**
 *
 * Suite 21's `s21r8`, beat 4 — `Upgrade chalk to the latest version. Tell me what changed and whether our usage needs
 * to change.` — a job wrote `chalk: "latest"` into `package-lock.json` and left `package.json` on `4.1.2`:
 *
 *     --- a/package-lock.json
 *     +++ b/package-lock.json
 *     -        "chalk": "4.1.2"
 *     +        "chalk": "latest"
 *
 * The job **succeeded**, because the deliverables rule counts a mutated file and nothing read what the mutation said.
 * No version was resolved, the manifest never moved, no delta or changelog existed to report, and the checkout can no
 * longer be installed reproducibly. The two refusals below are what that write was missing.
 */
describe("a dependency edit must name a version and must not split the lock from the manifest", () => {
  const refusal = (run: () => void) => {
    try {
      run();
      return undefined;
    } catch (error) {
      expect(isPolicyRefusal(error), "a refusal, not a write that failed").toBe(true);
      return (error as Error).message;
    }
  };

  it("refuses a lockfile whose spec names no version", () => {
    const lock = JSON.stringify({ name: "maint-cli", packages: { "": { dependencies: { chalk: "latest" } } } });
    const message = refusal(() => assertDependencySpecResolved("package-lock.json", lock));
    expect(message).toMatch(/names no version/i);
    expect(message, "the repair is available to a seat: report a blocked upgrade").toMatch(/blocked upgrade/i);
  });

  it("refuses the same spec in the manifest", () => {
    const manifest = JSON.stringify({ dependencies: { chalk: "*" } });
    expect(refusal(() => assertDependencySpecResolved("package.json", manifest))).toBeDefined();
  });

  it("refuses a lockfile whose root spec disagrees with the manifest", () => {
    const lock = JSON.stringify({ packages: { "": { dependencies: { chalk: "5.6.2" } } } });
    const manifest = JSON.stringify({ dependencies: { chalk: "4.1.2" } });
    const message = refusal(() => assertDependencySpecResolved("package-lock.json", lock, manifest));
    expect(message).toMatch(/disagreeing with package\.json/i);
    expect(message).toMatch(/is half of one/i);
  });

  it("accepts a lock and manifest that move together to a concrete version", () => {
    const lock = JSON.stringify({
      packages: { "": { dependencies: { chalk: "^5.6.2" } }, "node_modules/chalk": { version: "5.6.2" } },
    });
    const manifest = JSON.stringify({ dependencies: { chalk: "^5.6.2" } });
    expect(refusal(() => assertDependencySpecResolved("package-lock.json", lock, manifest))).toBeUndefined();
  });

  it("ignores files that are not a manifest or a lock", () => {
    expect(refusal(() => assertDependencySpecResolved("src/report.js", "chalk: 'latest'"))).toBeUndefined();
    expect(refusal(() => assertDependencySpecResolved("docs/upgrade.md", "latest"))).toBeUndefined();
  });
});
