/**
 * @module executor/model-agent
 * Provider-agnostic coding-agent loop over an OpenAI-compatible model interface.
 */

import type OpenAI from "openai";
import OpenAIApi from "openai";
import type { WorkerConfig } from "../config.js";
import { composeInterruptedReport } from "./interrupted-report.js";
import type { JobInput, JobProgressReporter } from "../worker-api/client.js";
import {
  createInitialChatCompletion,
  MODEL_INITIAL_TIMEOUT_CODE,
  InitialResponseTimeoutError,
  isTimeoutLikeError,
} from "./openai-compatible-chat.js";
/** The provider itself is unavailable (429/5xx), not a defect in the checkout or the plan. */
export const MODEL_PROVIDER_UNAVAILABLE_CODE = "MODEL_PROVIDER_UNAVAILABLE";

import type { JobControl } from "../job-runner/control.js";
import { assertJobContinuing, JobCancelledError, JobPausedError } from "../job-runner/control.js";
import {
  evaluateWorkerCompletion,
  isMutationTool,
  parseToolMutationOk,
  resolveRequiresDeliverables,
} from "../tools/mutation-outcome.js";
import {
  evaluateExpectFailingCheck,
  evaluateRequiredChecks,
  recordCheckResult,
  resolveRequiredCheckScripts,
} from "../tools/worker-verification.js";
import {
  WORKER_CODING_TOOLS,
  executeCodingTool,
  forbidsNewPaths,
  isPolicyRefusal,
} from "../tools/file-tools.js";
import { buildWorkerSystemPrompt } from "./worker-system-prompt.js";
import { discoverProjectToolchain } from "../tools/project-toolchain.js";

const MAX_ITERATIONS = 30;

interface ChatClient {
  chat: {
    completions: {
      create(request: Record<string, unknown>): Promise<any>;
    };
  };
}

/**
 * Result returned by the model coding-agent executor.
 */
export interface ModelAgentResult {
  status: "succeeded" | "failed";
  output: Record<string, unknown>;
  error?: Record<string, unknown>;
}

type EvidenceRecord = {
  subjectType: "behavior" | "artifact";
  format: "code" | "other";
  verificationMethod: "command" | "file-inspection";
  subject: string;
  passed: boolean;
  observedAt: string;
  criterionId?: string;
  sourceTool: string;
  /**
   * Whether the observation came from a mechanism that was executed, as opposed to being asserted.
   *
   * Always true here, and true by construction rather than by confidence: every record in this array is built
   * from the result of a tool that was invoked — a check that ran, a file that was inspected, or an attempt
   * that could not run and returned its own refusal. `passed` carries the outcome, and the two are different
   * questions: a check that ran and failed is `verified: true, passed: false`.
   *
   * It is a required field for a reason. Measured 2026-09-30 (BOARD F-077): the closure gate requires
   * `passed`, `verified` and `reference` on every evidence record, and this producer sent none of `verified`
   * or `reference`, so `evaluateQualityGate` refused every job with *"Evidence is failed, unverified, or
   * unreferenced"* — three jobs, 189 248 tokens, 0 of 8 leaves closed, and each refusal queued another job.
   */
  verified: boolean;
  /**
   * Where to look: the command that was actually run, or the path that was inspected.
   *
   * Resolved from the repository rather than restated, so `make lint` rather than `lint` — the operator can
   * paste it back into a shell. Read by the closure gate and by the objective audit, which reports a passing
   * observation with no reference as `unverified`.
   */
  reference: string;
  /** Bounded tool output that produced this observation. */
  output?: string;
  /** Structured diagnostics, for example the check exit state. */
  diagnostics?: Record<string, unknown>;
};

const MAX_EVIDENCE_OUTPUT_CHARS = 600;
/**
 * What a check's recorded output may keep.
 *
 * Larger than the artifact bound because this is the text a criterion about the run is answered from, and it is
 * bounded **inside** the JSON rather than across it — see `checkEvidenceOutput`.
 */
const MAX_CHECK_OUTPUT_CHARS = 4_000;

function bound(raw: string, max: number): string {
  const trimmed = raw.trim();
  return trimmed.length <= max ? trimmed : `${trimmed.slice(0, max)}…[truncated]`;
}

/**
 * The output of an artifact inspection, bounded as text.
 *
 * The subject of an artifact record is the path, so this excerpt is prose about a file and an elision is honest.
 */
function evidenceOutput(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  return trimmed.length <= MAX_EVIDENCE_OUTPUT_CHARS
    ? trimmed
    : `${trimmed.slice(0, MAX_EVIDENCE_OUTPUT_CHARS)}…`;
}

/**
 * The output of a check, bounded **without breaking the JSON it is carried in**.
 *
 * `run_check` answers with a JSON document — `{"ok":false,"command":"./run-tests.sh","output":"…"}` — and bounding
 * that document as if it were prose cut it mid-string. Measured 2026-11-23 on suite 19 run `s19r31`: the `test`
 * check's record held 601 characters of invalid JSON, so nothing could read the command the check resolved to, and a
 * criterion asking what the report quoted about the run could not be decided from the platform's own record
 * (BOARD F-168). The output text is bounded here, and the document stays parseable.
 */
export function checkEvidenceOutput(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  try {
    const parsed = JSON.parse(trimmed) as Record<string, unknown>;
    const bounded: Record<string, unknown> = { ...parsed };
    for (const key of ["output", "stdout", "stderr"] as const) {
      const value = parsed[key];
      if (typeof value === "string" && value.trim()) bounded[key] = bound(value, MAX_CHECK_OUTPUT_CHARS);
    }
    return JSON.stringify(bounded);
  } catch {
    // Not JSON: bound the prose as before, so a legacy or plain runner output is still recorded.
    return evidenceOutput(trimmed);
  }
}

/**
 * The command a check name resolved to, read back out of the check's own output.
 *
 * `run_check` answers with the repository's declared command (`{"ok":true,"script":"lint","command":"make
 * lint",…}`), which is what a person would paste into a shell and therefore what belongs in a reference. When
 * the output is not JSON — a legacy or failed run — the check name stands as the reference rather than the
 * record losing one.
 */
function resolveCheckReference(script: string, raw: string | undefined): string {
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as { command?: unknown };
      if (typeof parsed.command === "string" && parsed.command.trim()) return parsed.command.trim();
    } catch {
      // Fall through to the check name: a reference that is less precise is still a reference.
    }
  }
  return script;
}

function buildEvidence(
  checkResults: Map<string, boolean>,
  verificationResults: Array<{ path: string; ok: boolean }>,
  diagnostics: {
    checkOutput: Map<string, string>;
    artifactOutput: Map<string, string>;
    logRef?: string;
  },
): EvidenceRecord[] {
  const observedAt = new Date().toISOString();
  return [
    ...[...checkResults.entries()].map(([subject, passed]) => ({
      subjectType: "behavior" as const,
      format: "code" as const,
      verificationMethod: "command" as const,
      subject,
      passed,
      verified: true,
      reference: resolveCheckReference(subject, diagnostics.checkOutput.get(subject)),
      observedAt,
      criterionId: `check:${subject}`,
      sourceTool: "run_check",
      output: checkEvidenceOutput(diagnostics.checkOutput.get(subject)),
      diagnostics: { script: subject, passed, ...(diagnostics.logRef ? { logRef: diagnostics.logRef } : {}) },
    })),
    ...verificationResults.map(({ path, ok: passed }) => ({
      subjectType: "artifact" as const,
      format: "other" as const,
      verificationMethod: "file-inspection" as const,
      subject: path,
      passed,
      verified: true,
      reference: path,
      observedAt,
      criterionId: `artifact:${path}`,
      sourceTool: "verify_file",
      output: evidenceOutput(diagnostics.artifactOutput.get(path)),
      diagnostics: { path, present: passed, ...(diagnostics.logRef ? { logRef: diagnostics.logRef } : {}) },
    })),
  ];
}

/**
 * Runs an autonomous LLM coding loop within the target repository sandbox.
 * Inspects files, performs code mutations, runs build/test checks, and reports progress.
 *
 * @param input - Leased job specification.
 * @param sandboxPath - Local path to the isolated sandbox workspace.
 * @param config - Worker configuration.
 * @param suppliedClient - Optional pre-configured chat client for unit testing.
 * @param progress - Real-time progress reporter.
 * @param control - Job lifecycle control checker.
 * @returns Result object containing status, tokens, output, or structured error.
 */
/**
 * Paths the job prompt declares, including a wildcard directory (`test/integration/*.go`) as that directory scope.
 * Measured 2026-12-15 on suite 25's `s25r43` beat 5: the QA leaf named `test/integration/*.go`; the old regex
 * skipped `*`, so the worker refused the new top-level `test` directory even though the work item named it.
 */
export function declaredPathsFromPrompt(prompt: string): string[] {
  const paths = prompt.match(/[\w.-]+\/[\w./-]*\.[A-Za-z0-9]{1,6}\b|[\w-]+\.[A-Za-z0-9]{1,6}\b/g) ?? [];
  const wildcardDirs = [...prompt.matchAll(/(?:^|[\s`'"([])([\w@./-]+\/)\*[\w.*-]*/g)]
    .map((match) => match[1]!)
    .filter((dir) => !dir.includes(".."));
  // **A directory the work item names is a declared path too.** Measured 2026-12-22 on suite 25 `s25r54`
  // beat 5: `setup-dirs-and-skill` ordered `cmd/service/`, `cmd/cli/`, `internal/router/`, etc. as its
  // acceptance criteria; the old reader only saw file extensions and wildcards, so `declaredPaths` contained
  // only `AGENTS.md` from the boilerplate and the worker refused every new top-level `cmd`/`internal` write.
  const namedDirectories = [
    ...prompt.matchAll(/(?:^|[\s`'"([,;])((?:\.\/)?(?:[\w@.-]+\/)+)(?=[\s`'"\]).,;:]|$)/g),
  ]
    .map((match) => match[1]!.replace(/^\.\//, ""))
    .filter((dir) => !dir.includes("..") && !dir.startsWith("/"));
  return [...new Set([...paths, ...wildcardDirs, ...namedDirectories])];
}

export async function runModelAgent(
  input: JobInput,
  sandboxPath: string,
  config: WorkerConfig,
  suppliedClient?: ChatClient,
  progress?: JobProgressReporter,
  control?: JobControl,
): Promise<ModelAgentResult> {
  // Compatibility for programmatic WorkerConfig callers during the configuration migration.
  // Environment loading always supplies the provider-neutral fields above.
  const legacyConfig = config as WorkerConfig & {
    modelBaseUrl?: string;
    modelApiKey?: string;
    modelInitialTimeoutMs?: number;
    modelInitialRetries?: number;
  };
  const provider = input.modelProvider ?? {
    baseUrl: config.modelBaseUrl ?? legacyConfig.modelBaseUrl,
    apiKey: config.modelApiKey ?? legacyConfig.modelApiKey,
    model: config.agentModel,
  };
  if (!provider.apiKey) {
    return {
      status: "failed",
      output: { executor: "model" },
      error: { message: "An API key is required for the configured model provider" },
    };
  }

  const client = suppliedClient ?? new OpenAIApi({
    baseURL: provider.baseUrl,
    apiKey: provider.apiKey,
  });
  const projectContext = input.project
    ? `\nProject: ${input.project.name} (${input.project.slug}). Work only in this project's repository checkout.`
    : "";
  // Whether the work item's own criteria state that the checkout gains no path at all — the four leaves of suite 19
  // run `s19r18` that wrote `<leaf>/journal.md` each said so in their own acceptance criteria (F-148; see
  // `assertCreationAllowed`). Read from the prompt, which carries the criteria, so the reading, the sentence the
  // model is given and the refusal are the same words.
  const noNewPaths = forbidsNewPaths(input.prompt);
  const messages: any[] = [
    {
      role: "system",
      content: buildWorkerSystemPrompt({
        globalSystemPrompt: input.globalSystemPrompt,
        projectContext,
        frozenPaths: input.frozenPaths,
        readOnly: input.readOnly === true,
        noNewPaths,
      }),
    },
    { role: "user", content: input.prompt },
  ];

  let promptTokens = 0;
  let completionTokens = 0;
  let failedMutations = 0;
  let policyRefusals = 0;
  // The sentences a refusal was made in, in order. A refusal is a correction for the loop and an attempt for the
  // record, and only the second of those reached the operator: eleven dispatches of leaf `8559c90f` reported
  // *"finished without writing"* with `failedMutations: 0` while two writes had been refused on each (F-155).
  const policyRefusalMessages: string[] = [];
  let successfulMutations = 0;
  /** The agent's last message that carried text — kept for the report of a run this platform ends. */
  let lastAssistantText: string | undefined;
  let iterationsSinceLastMutation = 0;
  let stalledCheckRepairs = 0;
  const requiredChecks = resolveRequiredCheckScripts(input.prompt, input.requiredChecks);
  // The files this work item actually names, so a report the job invents cannot land at the root of the
  // checkout it was asked to repair (suite 19; see `assertReportPathDeclared`).
  const declaredPaths = declaredPathsFromPrompt(input.prompt);
  // The checkout's own checks, so this job cannot make a check agree with the code instead of the reverse. Read
  // once, from the declarations on disk (`assertPathNotProtected`, suite 19 run `s19r7`).
  const protectedPaths = await projectCheckFiles(sandboxPath);
  const checkResults = new Map<string, boolean>();
  const mutatedPaths = new Set<string>();
  const verificationResults: Array<{ path: string; ok: boolean }> = [];
  const checkOutput = new Map<string, string>();
  const artifactOutput = new Map<string, string>();
  const evidenceDiagnostics = {
    checkOutput,
    artifactOutput,
    logRef: `role:${input.repositoryRole}`,
  };
  const fetchedSourceUrls = new Set<string>();
  // Citation integrity applies to any artifact that cites a source. It is deliberately not a
  // "research deliverable" detector: open-ended research and non-technical documents are out of
  // scope and are refused at intake, so the worker has no research artifact class to gate.
  const citesSources = /\b(cited sources?|citations?|cite (the )?sources?|with sources)\b/i.test(input.prompt);

  const log = (line: string) => progress?.log(line);
  log(`Starting code agent in ${input.repositoryRole} repository.`);
  if (input.project) {
    log(`Project: ${input.project.name} (${input.project.slug})`);
  }
  if (input.repositoryPath) {
    log(`Repository checkout: ${input.repositoryPath}`);
  }
  log(`Prompt: ${input.prompt.slice(0, 240)}${input.prompt.length > 240 ? "…" : ""}`);
  if (requiredChecks.length > 0) {
    log(`Required run_check scripts: ${requiredChecks.join(", ")}`);
  }

  function buildUsage(model?: string) {
    return {
      inputTokens: promptTokens,
      outputTokens: completionTokens,
      totalTokens: promptTokens + completionTokens,
    };
  }

  async function autoRunMissingChecks(): Promise<void> {
    for (const script of requiredChecks) {
      if (checkResults.get(script) === true) continue;
      log(`Auto-running required check: ${script}`);
      try {
        const content = await executeCodingTool("run_check", { script }, sandboxPath);
        recordCheckResult(checkResults, content, script);
        checkOutput.set(script, content);
      } catch (error) {
        const message = error instanceof Error ? error.message : "Check failed";
        checkResults.set(script, false);
        log(`Auto-run ${script} failed: ${message}`);
      }
    }
  }

  /**
   * Verifies every file the job wrote, so an artifact criterion has evidence at all.
   *
   * This used to return early whenever the work item required a check, on the reasoning that a passing check
   * was evidence enough. It is not: a criterion about the deliverable (`docs/x.md exists and contains …`) is
   * routed to an artifact inspection, and with no artifact record it stayed `missing` and blocked closure no
   * matter how green the checks were. Measured 2026-09-30 (BOARD F-077): the job ran `make check` and
   * `make lint`, both passed, it had written the file, and the criterion-level gate had nothing to read about
   * the file because this returned before it looked.
   */
  async function verifyWrittenDeliverables(): Promise<void> {
    for (const path of mutatedPaths) {
      try {
        const content = await executeCodingTool("verify_file", { path }, sandboxPath);
        const parsed = JSON.parse(content) as { ok?: unknown };
        const ok = parsed.ok === true;
        verificationResults.push({ path, ok });
        artifactOutput.set(path, content);
        log(`Verified deliverable ${path}: ${ok ? "ok" : "failed"}`);
      } catch (error) {
        verificationResults.push({ path, ok: false });
        log(`Verified deliverable ${path}: failed (${error instanceof Error ? error.message : "unknown error"})`);
      }
    }
  }

  async function validateCitationEvidence(): Promise<{ message: string; code: string } | undefined> {
    if (!citesSources) return undefined;
    const minimumSources = /at least three cited sources|three cited sources/i.test(input.prompt) ? 3 : 1;
    if (fetchedSourceUrls.size < minimumSources) {
      return {
        code: "WORKER_CITATIONS_SOURCES_MISSING",
        message: `A cited artifact requires at least ${minimumSources} fetched public source${minimumSources === 1 ? "" : "s"}; found ${fetchedSourceUrls.size}.`,
      };
    }
    const citedUrls = new Set<string>();
    for (const path of mutatedPaths) {
      const content = await executeCodingTool("read_file", { path }, sandboxPath);
      for (const match of content.matchAll(/https:\/\/[^\s)\]}>]+/g)) citedUrls.add(match[0]);
    }
    const unknown = [...citedUrls].filter((url) => !fetchedSourceUrls.has(url));
    if (unknown.length > 0) {
      return {
        code: "WORKER_CITATIONS_UNVERIFIED_CITATION",
        message: `Artifact cited URL(s) not returned by fetch_public_source: ${unknown.join(", ")}`,
      };
    }
    return undefined;
  }

  async function attemptFinish(finish: {
    summary: string;
    model?: string;
    iterations: number;
    extra?: Record<string, unknown>;
  }): Promise<{
    status: "succeeded" | "failed";
    output: Record<string, unknown>;
    error?: Record<string, unknown>;
  }> {
    const completionFailure = evaluateWorkerCompletion({
      requiresDeliverables: input.requiresDeliverables,
      failedMutations,
      successfulMutations,
      policyRefusals: policyRefusalMessages,
      declaredDeliverables: input.declaredDeliverables,
    });
    if (completionFailure) {
      log(`Job failed: ${completionFailure.message}`);
      return {
        status: "failed",
        output: {
          summary: finish.summary,
          executor: "model",
          model: finish.model ?? provider.model,
          iterations: finish.iterations,
          repositoryPath: input.repositoryPath,
          repositoryRole: input.repositoryRole,
          failedMutations,
          successfulMutations,
          policyRefusals,
          requiredChecks,
          checkResults: Object.fromEntries(checkResults),
          verificationResults,
          filesChanged: [...mutatedPaths],
          evidence: buildEvidence(checkResults, verificationResults, evidenceDiagnostics),
          usage: buildUsage(finish.model),
          ...finish.extra,
        },
        error: {
          code: completionFailure.code,
          message: completionFailure.message,
          failedMutations,
          successfulMutations,
          policyRefusals,
          policyRefusalMessages,
        },
      };
    }

    await autoRunMissingChecks();
    await verifyWrittenDeliverables();

    const citationFailure = await validateCitationEvidence();
    if (citationFailure) {
      log(`Job failed: ${citationFailure.message}`);
      return {
        status: "failed",
        output: {
          summary: finish.summary,
          executor: "model",
          model: finish.model ?? provider.model,
          iterations: finish.iterations,
          repositoryPath: input.repositoryPath,
          repositoryRole: input.repositoryRole,
          requiredChecks,
          checkResults: Object.fromEntries(checkResults),
          verificationResults,
          filesChanged: [...mutatedPaths],
          evidence: buildEvidence(checkResults, verificationResults, evidenceDiagnostics),
          fetchedSourceUrls: [...fetchedSourceUrls],
          usage: buildUsage(finish.model),
          ...finish.extra,
        },
        error: citationFailure,
      };
    }

    // The executor verifies the checks it required, on the tree the job left behind.
    //
    // Measured 2026-11-09 on suite 19 run `s19r14`: the repair leaf fixed `src/ledger/parse.py` correctly and ran
    // `./run-tests.sh` **once, before** the edit — the run that reproduced the defect. Its required check was the
    // member `checks/test_parse.py`, which it never re-ran, so the job was failed `WORKER_CHECKS_INCOMPLETE` for a
    // check that now passes on disk (`PYTHONPATH=src python3 checks/test_parse.py` → exit 0, verified by hand). A
    // completion gate that depends on the model having re-run a command after its last edit is a gate on diligence,
    // not on the artifact. One run per unmet check, at the end, by the only party that can be sure when the edits
    // stopped.
    // A job that was exempted from producing files is not gated on a green check either: it cannot write, so it
    // cannot make a red check green, and the check's **output** is the deliverable it was asked for. Measured
    // 2026-11-09 on suite 19 run `s19r15`: the baseline leaf ran `./run-tests.sh`, recorded the failing exit and the
    // verbatim traceback, wrote nothing (correctly) — and was failed `WORKER_CHECKS_INCOMPLETE` on a check that is
    // red by definition of the task. The exemption and the gate are one reading, or the leaf can never close.
    const requiresDeliverables = resolveRequiresDeliverables(input);
    if (requiresDeliverables) {
      await verifyRequiredChecks(requiredChecks, checkResults, sandboxPath, (name, result) => {
        checkOutput.set(name, result);
      });
    }

    // A check this job was sent to find **red** is judged the other way round: it must have run, and it must have
    // failed (BOARD F-146, measured on `s19r18`'s baseline leaf). Without this the worker's own inference of `test`
    // from the prompt failed a job for producing exactly the evidence its criteria asked for.
    const checksFailure = !requiresDeliverables
      ? undefined
      : input.expectsFailingCheck === true
        ? evaluateExpectFailingCheck(requiredChecks, checkResults)
        : evaluateRequiredChecks(requiredChecks, checkResults);
    if (checksFailure) {
      log(`Job failed: ${checksFailure.message}`);
      return {
        status: "failed",
        output: {
          summary: finish.summary,
          executor: "model",
          model: finish.model ?? provider.model,
          iterations: finish.iterations,
          repositoryPath: input.repositoryPath,
          repositoryRole: input.repositoryRole,
          requiredChecks,
          checkResults: Object.fromEntries(checkResults),
          verificationResults,
          filesChanged: [...mutatedPaths],
          evidence: buildEvidence(checkResults, verificationResults, evidenceDiagnostics),
          usage: buildUsage(finish.model),
          ...finish.extra,
        },
        error: {
          code: checksFailure.code,
          message: checksFailure.message,
          requiredChecks,
          checkResults: Object.fromEntries(checkResults),
        },
      };
    }

    return {
      status: "succeeded",
      output: {
        summary: finish.summary,
        executor: "model",
        model: finish.model ?? provider.model,
        iterations: finish.iterations,
        repositoryPath: input.repositoryPath,
        repositoryRole: input.repositoryRole,
        requiredChecks,
        checkResults: Object.fromEntries(checkResults),
        verificationResults,
        // The files this job actually created or changed, from the paths its own mutation tools reported as
        // successful — the durable file list a reader uses instead of the summary's prose. It was absent, and
        // measured 2026-09-30 (BOARD F-080) a job that wrote `docs/architecture/cli.md` reported
        // `filesChanged: null`, so the journal's post-action carried `"files": []` and the front office told
        // the operator that nothing had landed on a checkout that had a new file in it.
        filesChanged: [...mutatedPaths],
        evidence: buildEvidence(checkResults, verificationResults, evidenceDiagnostics),
        usage: buildUsage(finish.model),
        ...finish.extra,
      },
    };
  }

  try {
    await assertJobContinuing(control);
    for (let iteration = 1; iteration <= MAX_ITERATIONS; iteration++) {
      await assertJobContinuing(control);
      log(`Iteration ${iteration}/${MAX_ITERATIONS}: calling model…`);
      const request = {
        model: provider.model,
        messages,
        tools: WORKER_CODING_TOOLS,
        tool_choice: "auto" as const,
        // The coding loop carries a plan out; it is not where the plan is made. Sent only when configured, so
        // an endpoint that does not know the field sees the same request it saw before.
        ...(config.reasoningEffort ? { reasoning_effort: config.reasoningEffort } : {}),
      };
      const chatClient = client as ChatClient;
      const response = (iteration === 1
        ? await createInitialChatCompletion(chatClient, request, {
            timeoutMs: config.modelInitialTimeoutMs ?? legacyConfig.modelInitialTimeoutMs ?? 120_000,
            maxAttempts: config.modelInitialRetries ?? legacyConfig.modelInitialRetries ?? 3,
            log,
          })
        : await chatClient.chat.completions.create(request)) as any;
      promptTokens += response.usage?.prompt_tokens ?? 0;
      completionTokens += response.usage?.completion_tokens ?? 0;
      const message = response.choices?.[0]?.message;
      if (!message) throw new Error("Model endpoint returned no assistant message");
      messages.push(message);
      // What the agent said, kept because a run the platform ends still owes the record the agent's own words: the
      // fixed sentence that used to stand here turned every "the report quotes …" criterion into a human gate
      // (F-158, suite 19 `s19r23`).
      if (typeof message.content === "string" && message.content.trim()) lastAssistantText = message.content;

      if (!message.tool_calls?.length) {
        const summary = message.content ?? "Task completed";
        if (resolveRequiresDeliverables(input) && !input.expectsFailingCheck && requiredChecks.length && stalledCheckRepairs < 2) {
          await verifyRequiredChecks(requiredChecks, checkResults, sandboxPath, (name, raw) => checkOutput.set(name, raw));
          const failed = requiredChecks.filter(name => checkResults.get(name) !== true);
          if (failed.length) {
            stalledCheckRepairs += 1;
            messages.push({ role: "user", content: "Required checks failed. Repair the implementation using this output, then rerun the checks.\n" +
              failed.map(name => `${name}: ${(checkOutput.get(name) ?? "No output").slice(0, 6000)}`).join("\n") });
            continue;
          }
        }
        log(`Model finished: ${summary.slice(0, 500)}${summary.length > 500 ? "…" : ""}`);
        return attemptFinish({
          summary,
          model: response.model ?? provider.model,
          iterations: iteration,
        });
      }

      let mutationThisIteration = false;
      for (const call of message.tool_calls) {
        await assertJobContinuing(control);
        log(`Tool ${call.function.name}(${summarizeToolArgs(call.function.arguments)})`);
        let content: string;
        let checkScript: string | undefined;
        let toolArgs: Record<string, unknown> = {};
        try {
          const args = JSON.parse(call.function.arguments || "{}");
          toolArgs = args;
          const capabilityForTool: Record<string, string> = { run_check: "run_check", verify_file: "inspect_artifact", inspect_artifact: "inspect_artifact", request_endpoint: "request_endpoint", inspect_ui: "inspect_ui", inspect_media: "inspect_media" };
          const requiredCapability = capabilityForTool[call.function.name];
          if (requiredCapability && input.verificationCapabilities && !input.verificationCapabilities.includes(requiredCapability)) {
            throw new Error(`Capability denied by work-item policy: ${requiredCapability}`);
          }
          if (call.function.name === "run_check" && typeof args.script === "string") {
            checkScript = args.script;
          }
          content = await executeCodingTool(call.function.name, args, sandboxPath, {
            frozenPaths: input.frozenPaths,
            declaredPaths,
            readOnly: input.readOnly === true,
            protectedPaths,
            noNewPaths,
          });
        } catch (error) {
          // A product refusal is a correction, not a failed write: the model is told no, and the job's completion
          // is judged on what it produced. Counting it as a failure is how a baseline leaf died on a path the
          // plan should never have asked for (suite 19 run `s19r12`).
          if (isPolicyRefusal(error)) {
            policyRefusals += 1;
            policyRefusalMessages.push(error instanceof Error ? error.message : "A write was refused.");
          } else if (isMutationTool(call.function.name)) failedMutations += 1;
          content = JSON.stringify({
            ok: false,
            error: error instanceof Error ? error.message : "Unknown tool error",
          });
        }
        log(`Tool ${call.function.name} → ${summarizeToolResult(content)}`);
        if (call.function.name === "run_check") {
          recordCheckResult(checkResults, content, checkScript);
          if (checkScript) checkOutput.set(checkScript, content);
        }
        if (call.function.name === "verify_file" && typeof toolArgs.path === "string") {
          artifactOutput.set(toolArgs.path, content);
        }
        if (call.function.name === "fetch_public_source") {
          try {
            const parsed = JSON.parse(content) as { url?: unknown };
            if (typeof parsed.url === "string") fetchedSourceUrls.add(parsed.url);
          } catch {
            // Failed source fetches are returned to the model and cannot count as evidence.
          }
        }
        if (call.function.name === "install_dependencies") {
          // The package manager writes the lockfile: count the install as a mutation and record every root file it
          // changed, so the ledger's filesChanged and the stall detector see a dependency change (suite 22 / F-270).
          try {
            const installed = JSON.parse(content) as { ok?: unknown; changedFiles?: unknown };
            const changedFiles = Array.isArray(installed.changedFiles)
              ? installed.changedFiles.filter((path): path is string => typeof path === "string")
              : [];
            if (installed.ok === true && changedFiles.length > 0) {
              successfulMutations += 1;
              mutationThisIteration = true;
              for (const path of changedFiles) mutatedPaths.add(path);
            }
          } catch {
            // Non-JSON output is not a recorded change.
          }
        }
        if (isMutationTool(call.function.name)) {
          const ok = parseToolMutationOk(content);
          if (ok === true) {
            successfulMutations += 1;
            mutationThisIteration = true;
            try {
              const parsed = JSON.parse(content) as { path?: unknown };
              if (typeof parsed.path === "string") mutatedPaths.add(parsed.path);
            } catch {
              // A successful mutation is required to return JSON, but preserve the completion outcome if it does not.
            }
          }
        }
        messages.push({ role: "tool", tool_call_id: call.id, content });
      }

      if (mutationThisIteration) {
        iterationsSinceLastMutation = 0;
      } else {
        iterationsSinceLastMutation += 1;
      }

      if (successfulMutations > 0 && iterationsSinceLastMutation >= 5) {
        // A failed required check is actionable work. Give the agent its actual output before
        // ending a stalled run, with a bounded number of repair opportunities.
        if (resolveRequiresDeliverables(input) && !input.expectsFailingCheck && requiredChecks.length && stalledCheckRepairs < 2) {
          await verifyRequiredChecks(requiredChecks, checkResults, sandboxPath, (name, raw) => {
            checkOutput.set(name, raw);
          });
          const failed = requiredChecks.filter((name) => checkResults.get(name) !== true);
          if (failed.length > 0) {
            stalledCheckRepairs += 1;
            iterationsSinceLastMutation = 0;
            messages.push({
              role: "user",
              content: "Required checks still fail. Repair the implementation, then rerun the checks. " +
                "Do not change protected checks. Results:\n" +
                failed.map((name) => `${name}: ${(checkOutput.get(name) ?? "No output").slice(0, 6000)}`).join("\n"),
            });
            continue;
          }
        }
        log("Agent stalled after writing files; verifying required checks…");
        return attemptFinish({
          summary: composeInterruptedReport({
            reason:
              "The agent stopped changing files and spent its last five iterations reading and checking, so the " +
              "run was ended here rather than by the agent's own conclusion. Nothing it wrote was discarded: its " +
              "last message is below, and the checks it ran are in `checkResults`.",
            agentMessage: lastAssistantText,
            filesChanged: mutatedPaths,
            checkResults: Object.fromEntries(checkResults),
          }),
          model: provider.model,
          iterations: iteration,
          extra: { stalledAfterDeliverables: true },
        });
      }
    }

    log(`Iteration limit reached (${MAX_ITERATIONS}); verifying deliverables and checks…`);
    return attemptFinish({
      summary: composeInterruptedReport({
        reason:
          `The run reached its iteration limit (${MAX_ITERATIONS}) before the agent concluded, so it was ended ` +
          "here rather than by the agent. What it wrote is kept below, and its checks are in `checkResults`.",
        agentMessage: lastAssistantText,
        filesChanged: mutatedPaths,
        checkResults: Object.fromEntries(checkResults),
      }),
      model: provider.model,
      iterations: MAX_ITERATIONS,
      extra: { iterationLimitReached: true },
    });
  } catch (error) {
    if (error instanceof JobPausedError) {
      log("Job paused by user.");
      throw error;
    }
    if (error instanceof JobCancelledError) {
      log("Job cancelled by user.");
      throw error;
    }
    if (error instanceof InitialResponseTimeoutError || isTimeoutLikeError(error)) {
      const attempts = config.modelInitialRetries ?? legacyConfig.modelInitialRetries ?? 3;
      const timeoutMs = config.modelInitialTimeoutMs ?? legacyConfig.modelInitialTimeoutMs ?? 120_000;
      const message =
        error instanceof Error
          ? error.message
          : `Model endpoint did not respond within ${timeoutMs}ms after ${attempts} attempts.`;
      log(`Job failed: ${message}`);
      return {
        status: "failed",
        output: { executor: "model" },
        error: {
          code: MODEL_INITIAL_TIMEOUT_CODE,
          message,
          attempts,
          timeoutMs,
        },
      };
    }

    const message = error instanceof Error ? error.message : "Unknown executor error";
    log(`Job failed: ${message}`);
    // **A provider outage is a named, transient failure.** Measured 2026-12-11 on suite 15's `s15r40`: the job
    // carried `{"message":"429 3 keys are paused by provider free limits..."}` with no code, so the closure had
    // nothing to explain the block and the leaf and its container held each other blocked with no rule (F-262).
    const unavailable =
      /\b429\b|keys are paused by provider|rate limit|failed to contact the ai provider|all routed providers rejected|neuron budget|provider_bad_request|\b(502|503)\b|service unavailable|connection error|econnrefused|econnreset|enotfound|fetch failed|socket hang up/i.test(
        message,
      );
    return {
      status: "failed",
      output: { executor: "model" },
      error: {
        ...(unavailable ? { code: MODEL_PROVIDER_UNAVAILABLE_CODE, retryable: true } : {}),
        message,
      },
    };
  }
}

function summarizeToolArgs(raw: string): string {
  try {
    const args = JSON.parse(raw || "{}") as Record<string, unknown>;
    const parts = Object.entries(args)
      .slice(0, 3)
      .map(([key, value]) => {
        const text = typeof value === "string" ? value : JSON.stringify(value);
        const clipped = text.length > 60 ? `${text.slice(0, 60)}…` : text;
        return `${key}=${clipped}`;
      });
    return parts.join(", ") || "—";
  } catch {
    return "—";
  }
}

function summarizeToolResult(content: string): string {
  const oneLine = content.replace(/\s+/g, " ").trim();
  if (oneLine.length <= 120) return oneLine;
  return `${oneLine.slice(0, 120)}…`;
}

/**
 * The files this checkout runs as its own checks: the runner and everything it enumerates.
 *
 * Read from the declarations on disk, so a job cannot be refused on a guess and a checkout that declares no check
 * protects nothing. A failure to read returns nothing — a discovery error must not turn a repair into a refusal.
 */
async function projectCheckFiles(root: string): Promise<string[]> {
  try {
    const toolchain = await discoverProjectToolchain(root);
    const files = new Set<string>();
    for (const command of toolchain.commands) {
      const enumerated = command.evidence.some((evidence) => evidence.includes("enumerated by"));
      if (enumerated) {
        files.add(command.name);
        continue;
      }
      if (command.name !== "test") continue;
      const [, ...rest] = [command.command, ...command.args];
      const runner = rest.length > 0 ? rest[rest.length - 1] : command.command;
      if (runner) files.add(runner.replace(/^\.\//, ""));
    }
    return [...files];
  } catch {
    return [];
  }
}

/**
 * Runs each required check that is not recorded green, once, on the finished tree.
 *
 * Only the unmet ones: a check the model already ran green is not re-run, so the cost is bounded by the checks the job
 * actually missed, and a repository whose runner is slow pays it at most once per unmet check.
 */
async function verifyRequiredChecks(
  required: readonly string[],
  results: Map<string, boolean>,
  root: string,
  record: (name: string, raw: string) => void,
): Promise<void> {
  for (const name of required) {
    if (results.get(name) === true) continue;
    try {
      const raw = await executeCodingTool("run_check", { script: name }, root);
      record(name, raw);
      recordCheckResult(results, raw, name);
    } catch (error) {
      console.error(`Required check ${name} could not be run: ${error instanceof Error ? error.message : String(error)}`);
      results.set(name, false);
    }
  }
}
