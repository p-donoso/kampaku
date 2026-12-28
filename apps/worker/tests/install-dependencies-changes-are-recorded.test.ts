import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { WorkerConfig } from "../src/config.js";
import { runModelAgent } from "../src/executor/model-agent.js";
import { executeCodingTool } from "../src/tools/file-tools.js";

/**
 * **`install_dependencies` changes the lockfile, so the job record names it.**
 *
 * Measured 2026-12-14 on suite 22's `s22r43` beat 4: the worker edited `package.json` to `dotenv@18.0.10` and ran
 * `install_dependencies`; `package-lock.json` changed in the checkout, but `filesChanged` held only `package.json`
 * because the install tool was neither a mutation nor returned its paths. The ledger under-reported the dependency
 * change, and the stall detector counted install as a non-mutation.
 */
const config: WorkerConfig = {
  coreUrl: "http://127.0.0.1:8080",
  workerId: "worker-id",
  workerName: "test-worker",
  workspaceRoot: "/workspace",
  executorMode: "endpoint",
  modelBaseUrl: "http://localhost:3001/v1",
  modelApiKey: "test-key",
  agentModel: "auto",
  pollIntervalMs: 2_000,
  modelInitialTimeoutMs: 120_000,
  modelInitialRetries: 3,
};

function localDependencyProject() {
  const root = mkdtempSync(join(tmpdir(), "kampaku-install-files-"));
  mkdirSync(join(root, "local-dep"), { recursive: true });
  writeFileSync(join(root, "local-dep", "package.json"), JSON.stringify({ name: "local-dep", version: "1.0.0" }));
  writeFileSync(
    join(root, "package.json"),
    JSON.stringify({ name: "fixture", packageManager: "npm@10", version: "1.0.0", private: true, dependencies: { "local-dep": "file:./local-dep" } }),
  );
  return root;
}

describe("install_dependencies records the lockfile it changed (suite 22 / F-270)", () => {
  it("returns changedFiles including package-lock.json", async () => {
    const root = localDependencyProject();
    try {
      const installed = JSON.parse(await executeCodingTool("install_dependencies", {}, root)) as {
        ok: boolean;
        changedFiles?: string[];
      };
      expect(installed.ok).toBe(true);
      expect(installed.changedFiles).toContain("package-lock.json");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);

  it("puts the lockfile in the job's filesChanged and counts install as a mutation", async () => {
    const root = localDependencyProject();
    try {
      const completion = (toolCall?: { id: string; name: string; args: unknown }) => ({
        model: "auto",
        choices: [
          {
            message: {
              role: "assistant",
              content: toolCall ? null : "Installed and verified.",
              tool_calls: toolCall
                ? [{ id: toolCall.id, type: "function" as const, function: { name: toolCall.name, arguments: JSON.stringify(toolCall.args) } }]
                : undefined,
            },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
      let calls = 0;
      const create = vi.fn().mockImplementation(async () => {
        calls += 1;
        if (calls === 1) return completion({ id: "c-install", name: "install_dependencies", args: {} });
        return completion({ id: `c-read-${calls}`, name: "read_file", args: { path: "package.json" } });
      });
      const result = await runModelAgent(
        {
          prompt: "Install dependencies",
          repositoryRole: "core",
          repositoryPath: root,
          requiresDeliverables: true,
        },
        root,
        config,
        { chat: { completions: { create } } } as never,
      );
      expect(result.status).toBe("succeeded");
      expect((result.output as { filesChanged?: string[] }).filesChanged).toContain("package-lock.json");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  }, 60_000);
});
