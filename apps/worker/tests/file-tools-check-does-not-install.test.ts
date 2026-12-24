import { describe, expect, it } from "vitest";
import {
  assertCheckDoesNotMutateTheCheckout,
  isPolicyRefusal,
} from "../src/tools/file-tools.js";

/**
 * **A check does not install from a registry, and it does not rewrite the manifest it is checking (BOARD F-198).**
 *
 * Suite 21's `s21r8`, beat 4. The job asked to upgrade chalk answered with `test/chalk-compat.test.js`, whose cases ran
 * `npm view chalk@latest`, **rewrote `package.json` to `chalk: "latest"`**, ran `npm install`, ran the suite, and
 * restored the manifest in a `finally`. All five cases passed, the declared check went green, the leaf closed, and the
 * emperor was told the upgrade was done — while `package.json` still read `4.1.2` and the lock had been left saying
 * `latest`.
 *
 * Evidence lives in a check that reads the repository, not in an act that changes it.
 */
describe("a check must not install, resolve or rewrite the manifest it runs against", () => {
  const refusal = (run: () => void) => {
    try {
      run();
      return undefined;
    } catch (error) {
      expect(isPolicyRefusal(error), "a refusal, not a write that failed").toBe(true);
      return (error as Error).message;
    }
  };

  const measured = `const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
test("install chalk@latest and run full test suite", async () => {
  pkg.dependencies.chalk = "latest";
  fs.writeFileSync("package.json", JSON.stringify(pkg, null, 2));
  const installResult = spawnSync("npm", ["install"]);
  assert.equal(installResult.status, 0);
});
`;

  it("refuses the case that shipped on s21r8", () => {
    const message = refusal(() => assertCheckDoesNotMutateTheCheckout("test/chalk-compat.test.js", measured));
    expect(message).toMatch(/a check reads the repository/i);
    expect(message, "the repair is stated, not only the refusal").toMatch(/report the version delta/i);
  });

  it("refuses a registry read even when nothing is installed", () => {
    const content = 'test("version", () => spawnSync("npm", ["view", "chalk@latest", "version"]));\n';
    expect(refusal(() => assertCheckDoesNotMutateTheCheckout("tests/version.spec.ts", content))).toBeDefined();
  });

  it("leaves a check that only reads files alone", () => {
    const content = `test("rounds up at the half minute", () => {
  assert.equal(roundMinutes(30), 60);
});
`;
    expect(refusal(() => assertCheckDoesNotMutateTheCheckout("test/report.test.js", content))).toBeUndefined();
  });

  it("leaves a package-manager call outside a check file alone", () => {
    // A script or a CI workflow may legitimately install; the rule is about what a *check* does while it runs.
    expect(refusal(() => assertCheckDoesNotMutateTheCheckout("scripts/bootstrap.js", 'spawnSync("npm", ["install"]);'))).toBeUndefined();
    expect(refusal(() => assertCheckDoesNotMutateTheCheckout("package.json", '{"scripts":{"ci":"npm ci"}}'))).toBeUndefined();
  });
});
