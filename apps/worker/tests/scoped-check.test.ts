import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { executeCodingTool } from "../src/tools/file-tools.js";

const dirs: string[] = [];
function temp() {
  const dir = mkdtempSync(join(tmpdir(), "kampaku-scoped-"));
  dirs.push(dir);
  return dir;
}
afterEach(() => { for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true }); });

describe("package-scoped checks", () => {
  it("runs only the named package and reports its own evidence", async () => {
    const root = temp();
    for (const [name, status] of [["api", 0], ["client", 1]] as const) {
      mkdirSync(join(root, "packages", name), { recursive: true });
      writeFileSync(join(root, "packages", name, "Makefile"), `test:\n\t@exit ${status}\n`);
    }
    const result = JSON.parse(await executeCodingTool("run_check", { script: "packages/api::test" }, root));
    expect(result).toMatchObject({ ok: true, script: "packages/api::test" });
    expect(result.command).toContain("packages/api");
    const sibling = JSON.parse(await executeCodingTool("run_check", { script: "packages/client::test" }, root));
    expect(sibling.ok).toBe(false);
  }, 60_000);

  it("rejects traversal, symlinks outside the checkout and undeclared checks", async () => {
    const root = temp(), outside = temp();
    writeFileSync(join(outside, "Makefile"), "test:\n\t@exit 0\n");
    symlinkSync(outside, join(root, "escape"));
    await expect(executeCodingTool("run_check", { script: "../outside::test" }, root)).rejects.toThrow();
    await expect(executeCodingTool("run_check", { script: "escape::test" }, root)).rejects.toThrow();
    mkdirSync(join(root, "empty"));
    await expect(executeCodingTool("run_check", { script: "empty::test" }, root)).rejects.toThrow();
  });
});
