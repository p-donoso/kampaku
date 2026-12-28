import { describe, expect, it } from "vitest";
import {
  evaluateRequiredChecks,
  inferRequiredCheckScripts,
  recordCheckResult,
  resolveRequiredCheckScripts,
} from "../src/tools/worker-verification.js";

describe("worker-verification", () => {
  it("infers required scripts from acceptance criteria text", () => {
    const text =
      "AC: npm install && npm test && npm run build && npm run test:e2e all exit 0";
    expect(inferRequiredCheckScripts(text)).toEqual(["test:e2e", "build", "test"]);
  });

  it("requires all inferred scripts to pass", () => {
    const required = ["test", "build"];
    const results = new Map<string, boolean>([["test", true]]);
    expect(evaluateRequiredChecks(required, results)?.message).toContain("build");
  });

  it("fails when a required script was run but failed", () => {
    const required = ["build"];
    const results = new Map<string, boolean>([["build", false]]);
    expect(evaluateRequiredChecks(required, results)?.message).toContain("failed");
  });

  it("records JSON run_check results", () => {
    const results = new Map<string, boolean>();
    recordCheckResult(results, JSON.stringify({ ok: true, script: "test" }));
    expect(results.get("test")).toBe(true);
  });

  it("records a failed run_check error JSON as failed, not passed (suite 21 s21r43)", () => {
    // Suite 21 `s21r43` job `71db8c63`: a tool error JSON without `script` used to fall through to legacy success.
    const results = new Map<string, boolean>();
    recordCheckResult(
      results,
      JSON.stringify({ ok: false, error: "Capability denied by work-item policy: run_check" }),
      "test",
    );
    expect(results.get("test")).toBe(false);
    // A legacy plain-text run_check output still counts as success when the tool did not throw.
    const legacy = new Map<string, boolean>();
    recordCheckResult(legacy, "all good", "test");
    expect(legacy.get("test")).toBe(true);
  });

  it("does not record an undeclared check error as a failed check (suite 22 s22r44)", () => {
    // Suite 22 `s22r44` job `d99783c3`: the worker called run_check for `build` on a project declaring only `test`;
    // run_check answered {"ok":false,"error":"This repository declares no \"build\" check..."}. With F-269 fixed,
    // recording it as `build: false` made closure refuse `Structured evidence failed: build` for a check no
    // repository declared.
    const results = new Map<string, boolean>();
    recordCheckResult(
      results,
      JSON.stringify({
        ok: false,
        error: 'This repository declares no "build" check. Discovered toolchains: node (package.json).',
      }),
      "build",
    );
    expect(results.has("build")).toBe(false);
  });

  it("does not infer test:e2e from planner boilerplate outside acceptance criteria", () => {
    const prompt = [
      "Implement rectangle tool",
      "",
      "Acceptance criteria:",
      "- File exists at src/tools/RectangleTool.tsx",
      "- npm run build exits 0",
      "",
      "When acceptance criteria mention npm scripts by name, run each listed script via run_check.",
    ].join("\n");
    expect(resolveRequiredCheckScripts(prompt)).toEqual(["build"]);
  });

  it("prefers explicit requiredChecks from job input", () => {
    const prompt = "Acceptance criteria:\n- npm run test:e2e passes";
    expect(resolveRequiredCheckScripts(prompt, ["docs:build"])).toEqual(["docs:build"]);
  });
});

it("does not record a refused command as an executed check", () => {
  const results = new Map<string, boolean>();
  recordCheckResult(results, '{"ok":false,"error":"Invalid script name"}', "run main.go");
  expect(results.size).toBe(0);
});
