import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { packageCheckIdentity } from "../src/tools/package-check-identity.js";
import { packageCheckIdentity as corePackageCheckIdentity } from "../../core/src/application/pm/package-check-identity.js";
import { executeCodingTool } from "../src/tools/file-tools.js";

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

describe("stable package check execution", () => {
  it("uses the same identities as Core for named and anonymous packages", () => {
    const root = mkdtempSync(join(tmpdir(), "kampaku-check-identity-")); roots.push(root);
    for (const [marker, content] of [
      ["Cargo.toml", '[package]\nname = "example"\nversion = "1.0.0"\n'],
      ["pyproject.toml", '[project]\nname = "example"\nversion = "1.0.0"\n'],
      ["go.mod", "module example.test/package\n"],
      ["Makefile", "check:\n\t@true\n"],
    ]) {
      writeFileSync(join(root, marker), content);
      expect(packageCheckIdentity(root)).toBe(corePackageCheckIdentity(root));
      expect(packageCheckIdentity(root)).toMatch(/^pkg-[a-f0-9]{24}$/);
      if (marker === "Cargo.toml" || marker === "pyproject.toml") {
        const identity = packageCheckIdentity(root);
        writeFileSync(join(root, marker), content.replace("1.0.0", "2.0.0"));
        expect(packageCheckIdentity(root)).toBe(identity);
      }
      rmSync(join(root, marker));
    }
  });

  it("executes a moved package and rejects ambiguous identities", async () => {
    const root = mkdtempSync(join(tmpdir(), "kampaku-worker-stable-")); roots.push(root);
    const old = join(root, "old"), moved = join(root, "moved");
    mkdirSync(old);
    const manifest = JSON.stringify({ name: "@example/api", packageManager: "npm@10", scripts: { test: "node -e 'process.exit(0)'" } });
    writeFileSync(join(old, "package.json"), manifest);
    const identity = packageCheckIdentity(old)!;
    renameSync(old, moved);
    const result = JSON.parse(await executeCodingTool("run_check", { script: identity + "::test" }, root));
    expect(result.ok).toBe(true);
    expect(result.command).toContain("moved");
    mkdirSync(old); writeFileSync(join(old, "package.json"), manifest);
    await expect(executeCodingTool("run_check", { script: identity + "::test" }, root)).rejects.toThrow(/2 matches/);
  }, 60_000);
});
