import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { isIncidentalCheckoutPath } from "../../src/application/pm/incidental-paths.js";

/**
 * **A check's compiled output is a byproduct, not the leaf's deliverable.** Suite 25 `s25r46` beat 5
 * measured `go build ./...` in a single-main-package module writing the executable `s25r46` at the repo
 * root; the neutral seed .gitignore ignores only `build/` and `bin/`, so closure refused the leaf
 * `files_changed_out_of_scope: s25r46` even though the job's declared files were go.mod/main.go/Makefile
 * (F-294).
 */
describe("compiled binaries left by declared checks are incidental", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
    root = undefined;
  });

  it("ignores an ELF executable at the checkout root", () => {
    root = mkdtempSync(join(tmpdir(), "kampaku-incidental-elf-"));
    writeFileSync(join(root, "s25r46"), Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]));
    writeFileSync(join(root, "main.go"), "package main\n");
    expect(isIncidentalCheckoutPath("s25r46", root)).toBe(true);
    expect(isIncidentalCheckoutPath("main.go", root)).toBe(false);
    // Path traversal is never incidental.
    expect(isIncidentalCheckoutPath("../s25r46", root)).toBe(false);
  });
});
