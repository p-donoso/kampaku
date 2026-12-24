import { describe, expect, it } from "vitest";
import { runModelAgent } from "../src/executor/model-agent.js";
import { MODEL_PROVIDER_UNAVAILABLE_CODE } from "../src/executor/model-agent.js";
import type { WorkerConfig } from "../src/config.js";
import type { JobInput } from "../src/worker-api/client.js";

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
  modelInitialRetries: 1,
};

/**
 * **A provider outage is a named, transient failure.**
 *
 * Measured 2026-12-11 on suite 15's `s15r40`: the job failed with only `{"message":"429 3 keys are paused by
 * provider free limits..."}`. Core had no code to explain the block, the leaf and its container held each
 * other blocked, and `projects blocked` could name no rule — only `release` cleared it (BOARD F-262).
 */
describe("a provider 429 is a named failure with a recovery decision", () => {
  it("carries MODEL_PROVIDER_UNAVAILABLE and is retryable", async () => {
    const input: JobInput = {
      prompt: "Add a --version flag to the CLI.",
      repositoryRole: "core",
      requiresDeliverables: true,
    };
    const result = await runModelAgent(input, "/tmp/kampaku-provider-429", config, {
      chat: {
        completions: {
          create: async () => {
            throw new Error(
              "Failed to contact the AI provider: 429 3 keys are paused by provider free limits, and the first comes back in about 1 minute. Add keys from more providers in Keys.",
            );
          },
        },
      },
    });

    expect(result.status).toBe("failed");
    expect(result.error?.code).toBe(MODEL_PROVIDER_UNAVAILABLE_CODE);
    expect(result.error?.retryable).toBe(true);
    expect(String(result.error?.message)).toMatch(/429/);
  });

  it("names an exhausted provider neuron budget / rejected route as provider unavailable", async () => {
    // Suite 22 s22r42/s22r43: gpt-oss-120b answered 400 "All routed providers rejected the request as invalid ...
    // Cloudflare neuron budget ...". With no code, the repetition guard counted it fruitless and wedged the leaf.
    const result = await runModelAgent(
      { prompt: "Upgrade dotenv", repositoryRole: "core", requiresDeliverables: false },
      "/tmp/kampaku-provider-neurons",
      config,
      {
        chat: {
          completions: {
            create: async () => {
              throw new Error(
                '400 All routed providers rejected the request as invalid. Attempt trail: cloudflare/@cf/openai/gpt-oss-120b key1: provider_bad_request. Last error: Cloudflare neuron budget: this call may use up to 672 neurons and 474 are left under today\'s cap.',
              );
            },
          },
        },
      },
    );
    expect(result.status).toBe("failed");
    expect(result.error?.code).toBe(MODEL_PROVIDER_UNAVAILABLE_CODE);
    expect(result.error?.retryable).toBe(true);
  });

  it("treats an unreachable endpoint as the same transient failure", async () => {
    // The forced-outage probe on suite 15's `s15r42` answered `Connection error.`; the worker must name that
    // too, or a dead endpoint produces the same ruleless block as the 429.
    const input: JobInput = {
      prompt: "Add a --version flag to the CLI.",
      repositoryRole: "core",
      requiresDeliverables: true,
    };
    const result = await runModelAgent(input, "/tmp/kampaku-provider-offline", config, {
      chat: {
        completions: {
          create: async () => {
            throw new Error("Connection error.");
          },
        },
      },
    });
    expect(result.status).toBe("failed");
    expect(result.error?.code).toBe(MODEL_PROVIDER_UNAVAILABLE_CODE);
    expect(result.error?.retryable).toBe(true);
  });
});
