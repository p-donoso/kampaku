import { afterEach, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
vi.mock("@kampaku/toolchains", async (importOriginal) => {
  const catalog = await importOriginal<typeof import("@kampaku/toolchains")>();
  catalog.staticToolchains.push({ id: "example", language: "Example", manifests: ["example.manifest"],
    checks: [{ name: "test", command: "example-runner", args: ["verify"] }] });
  return catalog;
});

const root = mkdtempSync(join(tmpdir(), "kampaku-catalog-"));
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

it("uses one catalog entry for context, declared commands and criterion inference", async () => {
  writeFileSync(join(root, "example.manifest"), "");
  mkdirSync(join(root, "moved"));
  writeFileSync(join(root, "moved", "example.manifest"), "");
  const { packageCheckIdentity } = await import("../../src/application/pm/package-check-identity.js");
  expect(packageCheckIdentity(root)).toMatch(/^pkg-/);
  expect(packageCheckIdentity(join(root, "moved"))).toBe(packageCheckIdentity(root));
  const { buildProjectContext } = await import("../../src/application/project-context.js");
  const { resolveDeclaredCheckCommands } = await import("../../src/application/pm/declared-checks.js");
  const { inferRequiredCheckScripts } = await import("../../src/application/pm/work-item-checks.js");
  const nestedRoot = join(root, "nested-root");
  mkdirSync(join(nestedRoot, "nested"), { recursive: true });
  writeFileSync(join(nestedRoot, "nested", "example.manifest"), "");
  const { traceabilityOf } = await import("../../src/delegator/check-validation.js");
  expect(traceabilityOf("`example-runner verify` in `nested/example.manifest` exits 0", "test", nestedRoot))
    .toEqual({ evidence: "test declared by nested/example.manifest" });
  expect(traceabilityOf("`npm test` in `nested/example.manifest` exits 0", "test", nestedRoot)).toBeUndefined();
  expect(traceabilityOf("`example-runner verifying` in `nested/example.manifest` exits 0", "test", nestedRoot)).toBeUndefined();
  const context = buildProjectContext({ id: "p", slug: "p", name: "P", status: "active",
    repositories: [{ url: pathToFileURL(root).href, role: "primary" }], createdAt: "", updatedAt: "" });
  expect(context.repositories[0].toolchains.value).toContain("Example");
  expect(resolveDeclaredCheckCommands(root)).toContainEqual({ name: "test", command: "example-runner verify", evidence: "example.manifest" });
  expect(inferRequiredCheckScripts("example-runner verify succeeds")).toContain("test");
});
