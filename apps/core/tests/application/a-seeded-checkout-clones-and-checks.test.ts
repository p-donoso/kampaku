import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, existsSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { seedExternalRepository } from "../../src/application/pm/repo-bootstrap.js";

/**
 * **A seeded repository is one a stranger can clone and check, and the stack the emperor named is the one seeded.**
 *
 * Measured 2026-12-10 on suite 06's `s06r20`: `initializedRepository: true` with seven files and **no commit**, so
 * `git clone file://…` produced an empty checkout and `make check` failed there (BOARD F-248); and a `stack:
 * "python"` request came back with the neutral file-presence check (BOARD F-249).
 */
describe("a seeded checkout clones and checks (suite 06 / F-248, F-249)", () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function temp(prefix: string): string {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    dirs.push(dir);
    return dir;
  }

  function cloneAndCheck(root: string): string {
    const clone = temp("kampaku-seed-clone-");
    execFileSync("git", ["clone", "-q", `file://${root}`, clone], { stdio: "ignore" });
    return execFileSync("sh", ["-c", "make check 2>&1"], { cwd: clone, encoding: "utf8" });
  }

  it("commits the seed on main, and a clone carries the Python check", () => {
    const root = temp("kampaku-seed-py-");
    const result = seedExternalRepository(root, "Seed Demo", { stack: "python" });

    expect(result.stackProfile).toBe("python");
    expect(result.initialCommit).toBe(true);
    expect(existsSync(join(root, "tests", "test_smoke.py"))).toBe(true);
    expect(readFileSync(join(root, "Makefile"), "utf8")).toContain("python3 -m unittest");
    const log = execFileSync("git", ["-C", root, "log", "--oneline"], { encoding: "utf8" });
    expect(log.trim().split("\n")).toHaveLength(1);

    // The clone path the reply recommends works and runs the declared check.
    const output = cloneAndCheck(root);
    expect(output).toMatch(/OK/);
  });

  it("commits the neutral seed too, and its clone's check passes", () => {
    const root = temp("kampaku-seed-neutral-");
    const result = seedExternalRepository(root, "Seed Demo");
    expect(result.stackProfile).toBe("neutral");
    expect(result.initialCommit).toBe(true);
    expect(cloneAndCheck(root)).toContain("check:");
  });
});
