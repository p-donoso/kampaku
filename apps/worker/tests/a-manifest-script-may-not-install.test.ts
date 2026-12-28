import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { executeCodingTool } from "../src/tools/file-tools.js";

/**
 * **A script the checkout can run is the same object whether it lives in `test/` or in `scripts` (BOARD F-213).**
 *
 * Suite 21's `s21r12`, beat 4. Asked for a version delta and an answer about API compatibility, the upgrade leaf added
 *
 *     "chalk:upgrade": "npm install --save-exact chalk@4"
 *
 * to `package.json`, left `dependencies.chalk` at the version it already had, ran the suite, and reported success.
 * F-198's rule refuses a *check file* that installs; a manifest is the same act one step out of reach, and every gate
 * above it saw only "a script was declared".
 */
describe("a manifest script that installs", () => {
  let root: string;

  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function checkout(manifest: Record<string, unknown> | string) {
    root = mkdtempSync(join(tmpdir(), "kampaku-manifest-script-"));
    const body = typeof manifest === "string" ? manifest : JSON.stringify(manifest, null, 2);
    return { path: join(root, "package.json"), body };
  }

  const base = {
    name: "maint-cli",
    version: "1.4.2",
    scripts: { test: "node --test" },
    dependencies: { chalk: "4.1.2" },
  };

  it("refuses a script whose body runs an installer, added to a manifest that already existed", async () => {
    const { path } = checkout(base);
    await executeCodingTool("write_file", { path, content: JSON.stringify(base, null, 2) }, root);
    const upgraded = { ...base, scripts: { ...base.scripts, "chalk:upgrade": "npm install --save-exact chalk@4" } };
    await expect(executeCodingTool("write_file", { path, content: JSON.stringify(upgraded, null, 2) }, root)).rejects.toThrow(
      /may not add `chalk:upgrade`/,
    );
  });

  it("refuses one added through replace_in_file too", async () => {
    const { path, body } = checkout(base);
    await executeCodingTool("write_file", { path, content: body }, root);
    await expect(
      executeCodingTool(
        "replace_in_file",
        {
          path,
          old_text: `"test": "node --test"`,
          new_text: `"test": "node --test",\n    "deps": "npm ci --omit=dev"`,
        },
        root,
      ),
    ).rejects.toThrow(/may not add `deps`/);
  });

  it("lets the dependency entry move, which is the change it was asked for", async () => {
    const { path, body } = checkout({ ...base, dependencies: { chalk: "6.0.1" } });
    await expect(executeCodingTool("write_file", { path, content: body }, root)).resolves.toContain("package.json");
  });

  it("lets a manifest keep an install script it already had", async () => {
    const withPostinstall = { ...base, scripts: { ...base.scripts, postinstall: "npm ci" } };
    const { path, body } = checkout(withPostinstall);
    await expect(executeCodingTool("write_file", { path, content: body }, root)).resolves.toContain("package.json");
  });
});
