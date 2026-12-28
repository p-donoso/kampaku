import { afterEach, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
vi.mock("@kampaku/toolchains", async (importOriginal) => {
  const catalog = await importOriginal<typeof import("@kampaku/toolchains")>();
  catalog.staticToolchains.push({ id: "example", language: "Example", manifests: ["example.manifest"],
    checks: [{ name: "test", command: "example-runner", args: ["verify"] }] });
  return catalog;
});
import { discoverProjectToolchain, findToolchainCommand, TOOLCHAIN_MARKERS } from "../src/tools/project-toolchain.js";
import { inferRequiredCheckScripts } from "../src/tools/worker-verification.js";

const root = mkdtempSync(join(tmpdir(), "kampaku-catalog-"));
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it("discovers and verifies a catalog entry without a new profile branch", async () => {
  writeFileSync(join(root, "example.manifest"), "");
  mkdirSync(join(root, "tests"));
  mkdirSync(join(root, "moved"));
  writeFileSync(join(root, "moved", "example.manifest"), "");
  const { packageCheckIdentity } = await import("../src/tools/package-check-identity.js");
  expect(packageCheckIdentity(root)).toMatch(/^pkg-/);
  expect(packageCheckIdentity(join(root, "moved"))).toBe(packageCheckIdentity(root));
  const toolchain = await discoverProjectToolchain(root);
  expect(toolchain.profiles.map(profile => profile.id)).toContain("example");
  expect(toolchain.profiles.map(profile => profile.id)).not.toContain("python");
  expect(TOOLCHAIN_MARKERS).toContain("example.manifest");
  expect(findToolchainCommand(toolchain, "test")).toMatchObject({
    command: "example-runner", args: ["verify"], evidence: ["example.manifest"],
  });
  expect(inferRequiredCheckScripts("example-runner verify succeeds")).toContain("test");
});
