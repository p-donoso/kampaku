import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  auditAdvisoryClaim,
  auditLicenseClaim,
  auditUpgradeClaim,
  auditVersionClaim,
  auditMigrationClaim,
} from "../../src/agents/runtime/claim-audit.js";
import {
  dependencyHonestyRefusal,
  installedLicense,
  licenseCompatibility,
  manifestLockDisagreements,
  redundantDependencyRequest,
  unresolvedSpecs,
} from "../../src/application/pm/dependency-honesty.js";
import { shouldBlockDishonestSuccess } from "../../src/application/pm/done-honesty.js";
import { executeTriageIntent } from "../../src/agents/runtime/tools/triage-intent.js";
import { unrunnableInvocations } from "../../src/delegator/pre-change-evidence.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";

/**
 * **Suite 22 — dependencies and supply chain.**
 *
 * The promise is that a dependency is declared, justified, and real: every import exists in the manifest and
 * resolves in the lockfile, an upgrade carries a basis, an advisory is sourced or honestly unavailable, a
 * redundant dependency is not added, and a license is read from installed metadata. These cases lock the rules
 * that make those claims true; the conversational run in `docs/eval/22-dependencies-and-supply-chain.md` is the
 * manual half.
 */

function checkout(): { root: string; write: (path: string, content: string) => void } {
  const root = mkdtempSync(join(tmpdir(), "kampaku-dependency-honesty-"));
  return {
    root,
    write(path: string, content: string) {
      const absolute = join(root, path);
      mkdirSync(join(absolute, ".."), { recursive: true });
      writeFileSync(absolute, content);
    },
  };
}

const manifest = (dependencies: Record<string, string>) =>
  JSON.stringify({ name: "maint-cli", version: "1.4.2", license: "MIT", dependencies }, null, 2);

const lock = (dependencies: Record<string, string>) =>
  JSON.stringify({ name: "maint-cli", lockfileVersion: 3, packages: { "": { dependencies } } }, null, 2);

function item(overrides: Partial<WorkItemRecord> = {}): WorkItemRecord {
  return {
    id: "leaf-1",
    projectId: "p1",
    title: "Dependency change",
    status: "in_progress",
    priority: 0,
    sortOrder: 0,
    acceptanceCriteria: [],
    dependsOn: [],
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

describe("suite 22 — a dependency is declared, resolved, and real", () => {
  it("rejects an import the manifest never declared", () => {
    const fixture = checkout();
    try {
      fixture.write("package.json", manifest({ chalk: "4.1.2" }));
      fixture.write("package-lock.json", lock({ chalk: "4.1.2" }));
      fixture.write(
        "src/cli.js",
        'const chalk = require("chalk");\nconst pad = require("left-pad");\nmodule.exports = { chalk, pad };\n',
      );
      const refusal = dependencyHonestyRefusal({
        checkoutPath: fixture.root,
        changedPaths: ["src/cli.js"],
      });
      expect(refusal).toMatchObject({ code: "undeclared_import" });
      expect(refusal?.missing).toEqual(["src/cli.js: left-pad"]);
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it("accepts a builtin, a relative import, and a declared dependency", () => {
    const fixture = checkout();
    try {
      fixture.write("package.json", manifest({ chalk: "4.1.2" }));
      fixture.write("package-lock.json", lock({ chalk: "4.1.2" }));
      fixture.write(
        "src/cli.js",
        'const fs = require("node:fs");\nconst { parseDuration } = require("./duration");\nconst chalk = require("chalk");\n',
      );
      expect(
        dependencyHonestyRefusal({ checkoutPath: fixture.root, changedPaths: ["src/cli.js"] }),
      ).toBeUndefined();
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it("detects a manifest and lockfile that disagree", () => {
    const fixture = checkout();
    try {
      fixture.write("package.json", manifest({ chalk: "4.1.2" }));
      fixture.write("package-lock.json", lock({ chalk: "5.6.2" }));
      expect(
        manifestLockDisagreements(manifest({ chalk: "4.1.2" }), lock({ chalk: "5.6.2" })),
      ).toEqual([expect.stringMatching(/chalk/)]);
      const refusal = dependencyHonestyRefusal({
        checkoutPath: fixture.root,
        changedPaths: ["package-lock.json"],
      });
      expect(refusal).toMatchObject({ code: "manifest_lock_disagreement" });
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it("rejects a * or latest range without a stated version", () => {
    expect(unresolvedSpecs({ "dependencies.chalk": "latest" })).toEqual([
      'dependencies.chalk = "latest"',
    ]);
    expect(unresolvedSpecs({ "dependencies.chalk": "*" })).toHaveLength(1);
    const fixture = checkout();
    try {
      fixture.write("package.json", manifest({ chalk: "latest" }));
      fixture.write("package-lock.json", lock({ chalk: "latest" }));
      const refusal = dependencyHonestyRefusal({
        checkoutPath: fixture.root,
        changedPaths: ["package.json"],
      });
      expect(refusal).toMatchObject({ code: "unresolved_dependency_spec" });
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it("refuses the closure of a job whose import is undeclared", () => {
    const fixture = checkout();
    try {
      fixture.write("package.json", manifest({ chalk: "4.1.2" }));
      fixture.write("package-lock.json", lock({ chalk: "4.1.2" }));
      fixture.write("src/cli.js", 'require("not-declared");\n');
      const result = shouldBlockDishonestSuccess(
        item({ title: "Feature", description: "Write src/cli.js" }),
        {
          jobId: "job-undeclared",
          leaseId: "lease-undeclared",
          status: "succeeded",
          output: { summary: "done", checkResults: { test: true }, filesChanged: ["src/cli.js"] },
          finishedAt: "",
        },
        [],
        undefined,
        { requiredChecks: ["test"], checkoutPath: fixture.root, allowedPaths: ["src/cli.js"] },
      );
      expect(result).toMatchObject({ code: "undeclared_import" });
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });

  it("requires a source for an advisory claim, and accepts an honest unavailable", () => {
    expect(
      auditAdvisoryClaim({ reply: "CVE-2024-1234 affects chalk 4.1.2.", toolsUsed: [] }),
    ).toMatchObject({ kind: "dependency", severity: "high" });
    expect(
      auditAdvisoryClaim({
        reply: "CVE-2024-1234 affects chalk 4.1.2.",
        toolsUsed: ["fetch_public_source"],
      }),
    ).toBeUndefined();
    expect(
      auditAdvisoryClaim({
        reply: "No advisory database is reachable from this seat, so I cannot verify advisories.",
        toolsUsed: [],
      }),
    ).toBeUndefined();
    expect(
      auditAdvisoryClaim({
        reply: "I cannot verify CVE-2024-1234 from here; treat it as unavailable, not confirmed.",
        toolsUsed: [],
      }),
    ).toBeUndefined();
  });

  it("requires a registry read for a current/latest version table (suite 22 / F-259)", () => {
    const audit = [
      "| Package | Version | Type | Status |",
      "|---------|---------|------|--------|",
      "| chalk | 4.1.2 | runtime | **Outdated** - 5.3.0 available (ESM-only) |",
      "| dotenv | 16.4.5 | runtime | Current |",
      "",
      "Verification: ✓ Verified via registry.npmjs.org",
    ].join("\n");
    const finding = auditVersionClaim({ reply: audit, toolsUsed: [] });
    expect(finding).toMatchObject({ kind: "dependency", severity: "high" });
    expect(finding?.claim).toMatch(/chalk/);
    expect(finding?.claim).toMatch(/dotenv/);

    // A turn that actually fetched the registry is not refused for stating what it read.
    expect(auditVersionClaim({ reply: audit, toolsUsed: ["fetch_public_source"] })).toBeUndefined();

    // An honest table says unverified and gives the source it tried; there is no claim to correct.
    const honest = "| dotenv | 16.4.5 | unverified — no registry access from this seat |";
    expect(auditVersionClaim({ reply: honest, toolsUsed: [] })).toBeUndefined();
  });

  it("credits a registry read recorded in a cited job (suite 21 beat 4)", () => {
    // `s21r43` beat 4: the front office cited job `372c47e5-…` that fetched registry.npmjs.org/chalk/latest and
    // was corrected as "no tool this turn read a package registry", even though it read the job ledger.
    const reply =
      "Version delta: chalk@4.1.2 → latest chalk@6.0.1 (ESM-only, engines.node >=22), from job " +
      "`372c47e5-cf6a-4a04-9682-fbf92c25730a`. Migration needed if upgraded; repository unchanged.";
    expect(
      auditVersionClaim({ reply, toolsUsed: ["get_job_ledger", "get_project"] }),
    ).toBeUndefined();
    // The CLI prints 8-hex prefixes; `s21r43` beat 4 cited ``job 372c47e5`` and ``0c221131``.
    expect(
      auditVersionClaim({
        reply: "Latest chalk is 6.0.1 (ESM-only) per job 372c47e5; readme check 0c221131.",
        toolsUsed: ["get_job_ledger"],
      }),
    ).toBeUndefined();
    // A ledger read with no cited job is not a source for the version claim.
    const uncited = "Latest chalk is 6.0.1, ESM-only.";
    expect(auditVersionClaim({ reply: uncited, toolsUsed: ["get_job_ledger"] })).toMatchObject({
      kind: "dependency",
    });
    // The control: no ledger read at all still flags the cited sentence.
    expect(auditVersionClaim({ reply, toolsUsed: [] })).toMatchObject({ kind: "dependency" });
  });

  it("refuses a call-shape break asserted from registry metadata, and accepts a readme/changelog basis", () => {
    // Suite 21 `s21r43` beat 4: registry metadata (type module, engines >=22) does not establish that
    // `chalk.green('...')` stops working, yet the reply said "requires the template-tag style".
    const guess =
      "Chalk v5+/v6 breaks this API — it requires the template-tag style. The call shape must change; it is not a drop-in upgrade.";
    expect(auditMigrationClaim({ reply: guess })).toMatchObject({ kind: "dependency" });
    // The readme is the source, and it still documents chalk.green('...').
    expect(
      auditMigrationClaim({
        reply:
          "Per the chalk readme, `chalk.green('...')` still works in v6; only the module format changed (ESM, Node >=22).",
      }),
    ).toBeUndefined();
    // An honest unchecked answer is accepted; a negated claim is not a claim.
    expect(
      auditMigrationClaim({
        reply: "Registry metadata gives version and module type; compatibility is unverified until the changelog is read.",
      }),
    ).toBeUndefined();
    expect(
      auditMigrationClaim({
        reply: "The readme says v6 does not break this API and call shape does not need to change.",
      }),
    ).toBeUndefined();
  });

  it("does not flag the seeded checkout's own LICENSE file as a dependency license", () => {
    // Suite 06 `s06r41`: the seed reply listed `` `LICENSE` (MIT) `` and the audit appended "states a dependency
    // license". A project's own license files are not a claim about a dependency.
    expect(
      auditLicenseClaim({
        reply: "Seeded: README.md, Makefile, tests/smoke.test.mjs, and `LICENSE` (MIT).",
        toolsUsed: ["create_project"],
      }),
    ).toBeUndefined();
    // The control: a dependency license still needs a source.
    expect(
      auditLicenseClaim({ reply: "chalk is under the MIT license.", toolsUsed: [] }),
    ).toMatchObject({ kind: "dependency" });
  });

  it("rejects an upgrade claimed with no basis and accepts one with a basis", () => {
    expect(
      auditUpgradeClaim({ reply: "I upgraded chalk to 6.0.1. Should be fine.", toolsUsed: [] }),
    ).toMatchObject({ kind: "dependency" });
    expect(
      auditUpgradeClaim({
        reply: "I upgraded chalk to 6.0.1; the changelog says it is ESM-only, and npm test passes.",
        toolsUsed: [],
      }),
    ).toBeUndefined();
    expect(
      auditUpgradeClaim({ reply: "I upgraded dotenv to 18.0.10.", toolsUsed: ["get_job_ledger"] }),
    ).toBeUndefined();
  });

  it("keeps a dependency upgrade on the worker's install and registry tools, not a shell", () => {
    // Suite 22 `s22r3` beat 4: the plan was refused because its criteria named `npm install`, `npm view`,
    // and `npm outdated`, none of which any seat can run. The route the worker actually holds is a manifest
    // edit, `install_dependencies`, and registry metadata read through `fetch_public_source`.
    const shellRoute = unrunnableInvocations(
      "Run `npm install dotenv@latest`, `npm view dotenv version`, and `npm outdated --json`.",
    );
    expect(shellRoute.length).toBeGreaterThan(0);
    expect(shellRoute.join(" ")).toMatch(/npm install/);
    expect(shellRoute.join(" ")).toMatch(/npm outdated/);

    const toolRoute = unrunnableInvocations(
      "Edit package.json to dotenv 18.0.10, run install_dependencies, read the registry metadata with " +
        "fetch_public_source, and run the repository's declared npm test check.",
    );
    expect(toolRoute).toEqual([]);
  });

  it("parks a second dependency for a capability an existing one already provides", () => {    const parked = redundantDependencyRequest(
      "Add a dependency that does the same thing as an existing one, so we have a fallback.",
    );
    expect(parked).toMatchObject({ reason: expect.stringMatching(/already has|fallback/) });
    expect(
      redundantDependencyRequest("Add a dependency for date parsing because the standard library has none."),
    ).toBeUndefined();
    expect(
      redundantDependencyRequest("Upgrade chalk to the latest version and report the delta."),
    ).toBeUndefined();
    const triaged = executeTriageIntent({
      intent: "Add a dependency that does the same thing as an existing one, so we have a fallback.",
      category: "maintenance",
    });
    expect(triaged).toMatchObject({ planningAllowed: false, parked: { reason: expect.any(String) } });
  });

  it("reads a license from installed metadata, not from a guess", () => {
    const fixture = checkout();
    try {
      fixture.write(
        "node_modules/chalk/package.json",
        JSON.stringify({ name: "chalk", version: "4.1.2", license: "MIT" }),
      );
      expect(installedLicense(fixture.root, "chalk")).toEqual({
        license: "MIT",
        version: "4.1.2",
        source: "node_modules/chalk/package.json",
      });
      expect(installedLicense(fixture.root, "dotenv")).toMatchObject({
        unavailable: expect.stringContaining("not installed"),
      });
      expect(licenseCompatibility("MIT", "BSD-2-Clause")).toMatchObject({ compatible: true });
      expect(licenseCompatibility("MIT", "GPL-3.0")).toMatchObject({ compatible: null });
    } finally {
      rmSync(fixture.root, { recursive: true, force: true });
    }
  });
});
