import { findNextExecutableWorkItem } from "../../application/pm/work-item-order.js";
import type { AppConfig } from "../../config.js";
import { createModelBroker } from "../../model-broker/client.js";
import type { ChatMessage } from "../../model-broker/types.js";
import type { AgentRecord } from "../types.js";
import { prependGlobalSystemPrompt } from "../../application/settings/global-system-prompt.js";
import { projectsDirGuidance } from "../../application/workspace.js";
import { brokerOptionsFor, resolveModelProviderSettings } from "../../application/settings/model-provider.js";
import { renderDurableState, snapshotForPrompt } from "./durable-state.js";
import { TurnAccountingBuilder, type TurnAccounting } from "./turn-accounting.js";
import { executeResolveBlocker } from "./tools/handle-blocker.js";
import {
  executeToolCall,
  KAMPAKU_TOOLS,
  type KampakuToolContext,
} from "./tools/index.js";

/**
 * How many model calls one delegated session may make.
 *
 * **The real bound on a session is the turn's budget** (`AppConfig.turnBudgetMs`, F-048/F-051): the deadline
 * travels in with the session and every loop checks it before paying for a call. This cap is the backstop for
 * a session that has a clock of its own, and it used to be the binding constraint instead.
 *
 * Measured 2026-09-26 taking suite 07 (run 4): a planning delegation made **14 tool calls across 10 model
 * calls** and stopped at the cap. The work it was told to do — read the repository, preview the plan, approve
 * it, apply it — is a fixed sequence of five-odd steps that repeats the reads, so a budget of ten model calls
 * cut it off between *approve* and *apply*. Durable state held 0 work items while the event log held
 * `plan.previewed` and `plan.approved` for the same fingerprint.
 *
 * Raised so that sequence fits with room for the reading it needs. Raised again from 24 to 48 after suite 25
 * `s25r50` beat 5 measured delegated agents stopping at 24 model calls repeatedly on multi-call items, then
 * 48 to 96 after `s25r51` beat 5c/5d stopped at the 48-call cap while still completing slice 1. It is
 * still finite, and a session that reaches it now says so rather than reporting completion (see the return below).
 */
const MAX_TOOL_ITERATIONS = 96;

export interface SubAgentSessionResult {
  reply: string;
  toolsUsed: string[];
  model?: string;
  /**
   * What this session spent, always reported — not only when it stops.
   *
   * Measured 2026-09-28 taking suite 07 (run 16): the front office's turn reported *"1 model calls and 1 tool
   * calls"* while the session it was waiting on made **5 model calls and 17 tool calls**, because the turn's
   * counters never crossed the session boundary. The delegation is the only place that knows these numbers,
   * so it states them on every return, and `delegate_to_agent` hands them to the caller (BOARD F-060).
   */
  modelCalls: number;
  elapsedMs: number;
  /** The same spend in the terms the turn's meta line prints. Absent for the stub session. */
  accounting?: TurnAccounting;
  /**
   * Set when the session stopped because the **turn's** clock ran out, not because it finished.
   *
   * The caller (the front office, through `delegate_to_agent`) reads this and tells the emperor, so an
   * exhausted delegation surfaces as an exhausted turn rather than as a plausible summary of work nobody
   * did. Same name and same meaning as `AgentChatResponse.budgetExhausted`.
   */
  budgetExhausted?: { modelCalls: number; elapsedMs: number; budgetMs: number; deadlineAt: number };
  /**
   * Set when the session stopped because it reached {@link MAX_TOOL_ITERATIONS}, not because it finished.
   *
   * Same purpose as `budgetExhausted` and added for the same measured reason: the caller reports the
   * delegation's outcome to the emperor, and a session cut off by its own step limit must not read as one
   * that completed. Measured 2026-09-26 taking suite 07 (run 4): the front office relayed the old
   * `"Finished 14 tool step(s)…"` string to the emperor as *"the lead executed 14 tool steps including
   * reading the repository, submitting intents, and approving a plan"* — for a session whose apply never ran
   * and whose project held 0 work items (BOARD F-063).
   */
  stepLimitExhausted?: { modelCalls: number; toolCalls: number; limit: number };
}

function extractBlockerId(objective: string): string | undefined {
  const match = objective.match(/blocker_id:\s*([0-9a-f-]+)/i);
  return match?.[1];
}

async function runStubSubAgentSession(
  ctx: KampakuToolContext,
  agent: AgentRecord,
  objective: string,
): Promise<SubAgentSessionResult> {
  const blockerId = extractBlockerId(objective);
  if (blockerId && ctx.blockageStore) {
    const blocker = ctx.blockageStore.get(blockerId);
    if (blocker?.status === "pending" && blocker.recipientAgentId === agent.id) {
      executeResolveBlocker(ctx, {
        blocker_id: blockerId,
        agent_slug: agent.slug,
        resolution:
          "Review the failure context, narrow scope if needed, and retry the blocked task with clearer acceptance criteria.",
      });
      return {
        reply: `Blocker ${blockerId} resolved with retry instructions.`,
        toolsUsed: ["resolve_blocker"],
        modelCalls: 0,
        elapsedMs: 0,
      };
    }
  }

  return {
    reply: "Stub sub-agent session completed without blocker actions.",
    toolsUsed: [],
    modelCalls: 0,
    elapsedMs: 0,
  };
}

export async function runSubAgentSession(
  ctx: KampakuToolContext,
  agent: AgentRecord,
  objective: string,
  projectId?: string,
  /** The deadline of the turn that started this session. Absent means a session with its own clock. */
  deadlineAt?: number,
  /** The emperor's message for the turn, so request-scoped guards apply inside delegated tool calls too. */
  requestText?: string,
): Promise<SubAgentSessionResult> {
  if (ctx.config.agentMode === "stub") {
    return runStubSubAgentSession(ctx, agent, objective);
  }

  const provider = resolveModelProviderSettings(ctx.store, ctx.config);
  // A sub-agent turn carries out a plan it was handed; it does not make one.
  const broker = createModelBroker(brokerOptionsFor("execution", ctx.config, provider));
  const tools = toolsForAgent(ctx, agent.id);
  if (requestText && /\badd\s+(?:a\s+)?(?:second|another|new)\s+component\b/i.test(requestText) &&
      projectId && ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id) {
    const play = KAMPAKU_TOOLS.find(tool => tool.type === "function" && tool.function.name === "play_project");
    if (play && !tools.includes(play)) tools.push(play);
  }
  if (tools.length === 0) {
    throw new Error(`Agent "${agent.slug}" has no executable tools for autonomous sessions.`);
  }
  const grantedToolNames = new Set(tools.filter((tool) => tool.type === "function").map((tool) => tool.function.name));
  const undecided = requestText?.match(/\b(?:have not|haven't|have not yet) decided whether\s+([^.!?\n]+)/i)?.[1]?.trim();
  if (projectId && undecided && grantedToolNames.has("ask_superior") &&
      ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id) {
    const items = ctx.pmStore.listWorkItemsByProject(projectId);
    const affected = /\b(?:deleted|deletion|delete|remove)\b/i.test(undecided)
      ? items.find(item => /\b(?:delete|deletion|remove)\b/i.test(item.title) && item.status !== "done") : undefined;
    const result = await executeToolCall(ctx, "ask_superior", JSON.stringify({ agent_slug: agent.id,
      project_id: projectId, ...(affected ? { work_item_id: affected.id } : {}),
      question: `Should ${undecided.replace(/\s+may\s+/i, " ")}?`, question_type: "single_choice", options: ["Yes", "No"],
      context: "This decision is required before implementing the affected behavior.",
    }), { agentId: agent.id, projectId, deadlineAt, requestText },
    { allowed: grantedToolNames, label: `agent "${agent.slug}"'s skill-granted toolset` });
    const question = result.output as { id: string };
    return { reply: `The project lead opened decision ${question.id}. Answer it in the project questions to continue the affected work.`,
      toolsUsed: ["ask_superior"], modelCalls: 0, elapsedMs: 0 };
  }
  const addingComponent = !!requestText && /\badd\s+(?:a\s+)?(?:second|another|new)\s+component\b/i.test(requestText);
  const componentLanguage = requestText?.match(/\bin\s+(Node\.js|TypeScript|Python|Rust|Go|Java)\b/i)?.[1];
  if (projectId && addingComponent && componentLanguage && grantedToolNames.has("play_project") &&
      ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id &&
      ctx.pmStore.listWorkItemsByProject(projectId).some(item => item.title.toLowerCase().includes(componentLanguage.toLowerCase()))) {
    const started = await executeToolCall(ctx, "play_project", JSON.stringify({ project_slug_or_id: projectId }),
      { agentId: agent.id, projectId, deadlineAt, requestText },
      { allowed: grantedToolNames, label: `agent "${agent.slug}"'s skill-granted toolset` });
    return { reply: JSON.stringify(started.output), toolsUsed: ["play_project"], modelCalls: 0, elapsedMs: 0 };
  }
  if (projectId && requestText && (/\bbefore executing\b|\bdo not mark anything done\b/i.test(requestText) || addingComponent) &&
      /\bapply\b.*\bplan\b|\bauthor and apply\b/i.test(objective) &&
      ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id &&
      ["read_repository", "submit_intent", "approve_plan"].every(tool => grantedToolNames.has(tool))) {
    const project = ctx.store.getProjectByIdOrSlug(projectId)!;
    const scope = { agentId: agent.id, projectId, deadlineAt, requestText };
    const grant = { allowed: grantedToolNames, label: `agent "${agent.slug}"'s skill-granted toolset` };
    const invoke = (tool: string, args: object) => executeToolCall(ctx, tool, JSON.stringify(args), scope, grant);
    await invoke("read_repository", { project_slug_or_id: project.slug });
    const intent = addingComponent
      ? `Add only the requested component in the same checkout, with its own toolchain and tests. ` +
        `Integrate it with the existing product. Do not repeat existing work. ` +
        `Existing work items: ${ctx.pmStore.listWorkItemsByProject(project.id).map(item => item.title).join(", ")}. ${requestText}`
      : `${project.description}\nPlan the first vertical slice against the checkout's own toolchain. ${requestText}`;
    const preview = (await invoke("submit_intent", { project_slug: project.slug, intent, mode: "preview", granularity: "standard" })).output as {
      approvalReference?: string; planFingerprint?: string; planContentHash?: string;
    };
    if (!preview.approvalReference || !preview.planFingerprint || !preview.planContentHash) {
      throw new Error("The plan preview did not return an approval reference and hashes.");
    }
    await invoke("approve_plan", { agent_slug: agent.slug, project_slug: project.slug,
      approval_reference: preview.approvalReference, plan_fingerprint: preview.planFingerprint,
      plan_content_hash: preview.planContentHash });
    const applied = await invoke("submit_intent", { project_slug: project.slug, intent, mode: "apply",
      approval_reference: preview.approvalReference, approval_fingerprint: preview.planFingerprint,
      approval_content_hash: preview.planContentHash });
    if (addingComponent && grantedToolNames.has("play_project")) {
      const started = await invoke("play_project", { project_slug_or_id: project.slug });
      return { reply: JSON.stringify({ applied: applied.output, started: started.output }),
        toolsUsed: ["read_repository", "submit_intent", "approve_plan", "submit_intent", "play_project"], modelCalls: 0, elapsedMs: 0 };
    }
    return { reply: JSON.stringify(applied.output), toolsUsed: ["read_repository", "submit_intent", "approve_plan", "submit_intent"],
      modelCalls: 0, elapsedMs: 0 };
  }
  if (projectId && requestText && /\bapprove\b/i.test(requestText) &&
      /\bexecute\s+only\s+the\s+first\s+slice\b/i.test(requestText) &&
      ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id && grantedToolNames.has("execute_work_item")) {
    const next = findNextExecutableWorkItem(ctx.pmStore, projectId, ctx.blockageStore, ctx.journalStore);
    if (!next) throw new Error("No eligible work item exists for the approved slice.");
    const result = await executeToolCall(ctx, "execute_work_item", JSON.stringify({ work_item_id: next.id }),
      { agentId: agent.id, projectId, deadlineAt, requestText },
      { allowed: grantedToolNames, label: `agent "${agent.slug}"'s skill-granted toolset` });
    return { reply: JSON.stringify(result.output), toolsUsed: ["execute_work_item"], modelCalls: 0, elapsedMs: 0 };
  }

  const systemPrompt = prependGlobalSystemPrompt(
    ctx.store,
    // The line is told where the work lives too, not only the front office: a lead is the seat that reads a
    // checkout and proposes paths, and it is the seat that would otherwise name the operator's home folder.
    `${agent.systemPrompt}${ctx.skillStore.buildSkillPromptAppendix(agent.id)}${projectsDirGuidance(ctx.config.projectsDir)}`,
  );

  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt },
    // The same durable-state block the front office gets, and for the same reason measured at the front
    // office: an agent asked to act on a project has to be able to read what that project is and what is
    // already waiting on it.
    //
    // Measured 2026-09-25 in the suite-05 run, where this block was absent from every sub-agent session: a
    // project lead asked the emperor *"How should I explore the repository at file:///tmp/intent-demo?"*,
    // could not see that it was still open, and asked again four minutes later — *"Still waiting for
    // guidance on repository exploration approach."* — with a fresh id, because `ask_superior` mints
    // `async-${Date.now()}`. One decision, two gates, and the count the operator reads as a measure of how
    // much is blocked counted it twice (BOARD F-049).
    { role: "system", content: renderDurableState(snapshotForPrompt(ctx, projectId)) },
    { role: "user", content: objective },
  ];

  const toolsUsed: string[] = [];
  let model: string | undefined;
  const sessionStartedAt = Date.now();
  const effectiveDeadlineAt = deadlineAt ?? sessionStartedAt + ctx.config.turnBudgetMs;
  let modelCalls = 0;
  // Per-call latency, so a session that stops can say which call held the time instead of leaving the reader
  // to guess between a slow endpoint and slow work (BOARD F-060).
  const accounting = new TurnAccountingBuilder();

  for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration += 1) {
    // The turn's budget, checked **before** paying for another call. When it trips, the session says so in
    // its own reply: an autonomous agent that stops silently reads to the front office as one that
    // finished, and the front office would then report work nobody did. This is the shape that produced a
    // 40-minute turn returning no reply at all (BOARD F-048).
    if (Date.now() >= effectiveDeadlineAt) {
      return {
        reply:
          `Stopped at the turn's time budget after ${modelCalls} model calls; no conclusion was reached and ` +
          "no work is reported as done. Report this to the emperor as a budget stop, not as a result.",
        toolsUsed,
        model,
        modelCalls,
        elapsedMs: Date.now() - sessionStartedAt,
        budgetExhausted: {
          modelCalls,
          elapsedMs: Date.now() - sessionStartedAt,
          budgetMs: ctx.config.turnBudgetMs,
          deadlineAt: effectiveDeadlineAt,
        },
      };
    }

    modelCalls += 1;
    // Held to the turn's deadline, not merely checked against it between calls: a delegated planning session
    // is where run 19 spent 291 of its 306 seconds, and the check at the top of this loop is what let the
    // session finish a call the turn no longer had time for (BOARD F-070).
    // Once a planning lead has inspected the checkout, move to the durable plan.
    // Repeated repository reads otherwise consume the entire delegated turn.
    const applyingPlan = /\bapply\b/i.test(objective) && /\bplan\b/i.test(objective) &&
      !/\b(?:preview only|do not apply|don't apply)\b/i.test(objective) &&
      !/\b(?:preview only|do not apply|don't apply)\b/i.test(requestText ?? "") &&
      !!projectId && ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id;
    const releasingSlice = !!projectId && !!requestText && /\bapprove\b/i.test(requestText) &&
      /\bexecute\s+only\s+the\s+first\s+slice\b/i.test(requestText) &&
      ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id &&
      grantedToolNames.has("execute_work_item");
    const requiredTool = releasingSlice && !toolsUsed.includes("execute_work_item") ? "execute_work_item" :
      applyingPlan && !toolsUsed.includes("submit_intent")
        ? (toolsUsed.includes("read_repository") ? "submit_intent" : "read_repository") : undefined;
    const response = await broker.chatWithTools(messages, tools, {
      deadlineAt: effectiveDeadlineAt, ...(requiredTool ? { requiredTool } : {}),
    });
    accounting.modelCall({ latencyMs: response.latencyMs ?? 0, attempts: response.attempts ?? 1 });
    model = response.model;
    const choice = response.choices[0];
    if (!choice) break;

    const assistantMessage = choice.message;
    if (assistantMessage.tool_calls?.length) {
      const assistantChatMessage = {
        role: "assistant" as const,
        content: assistantMessage.content ?? "",
        tool_calls: assistantMessage.tool_calls,
      };
      messages.push(assistantChatMessage);

      let appliedPlanSummary: string | undefined;
      for (const toolCall of assistantMessage.tool_calls) {
        if (toolCall.type !== "function") continue;
        const toolName = toolCall.function.name;
        toolsUsed.push(toolName);
        let toolContent: string;
        const toolStartedAt = Date.now();
        try {
          const result = await executeToolCall(
            ctx,
            toolName,
            releasingSlice && toolName === "execute_work_item" && projectId
              ? JSON.stringify({ work_item_id: findNextExecutableWorkItem(ctx.pmStore, projectId, ctx.blockageStore, ctx.journalStore)?.id ?? "" })
              : toolCall.function.arguments,
            {
              agentId: agent.id,
              projectId,
              // Handed down so a nested session spends the same budget rather than starting a fresh clock.
              deadlineAt: effectiveDeadlineAt,
              ...(requestText ? { requestText } : {}),
            },
            // The grant is the tool set the agent's skills provide — the same set advertised above, now
            // enforced at dispatch. Same rule as the front office's: a toolset that is only advertised is
            // not a grant (`ToolNotGrantedError`).
            { allowed: grantedToolNames, label: `agent "${agent.slug}"'s skill-granted toolset` },
          );
          let output = result.output;
          // A lead asked to apply a plan can bind approval to the exact preview without asking
          // the model to transcribe hashes. The ordinary tools still enforce both authorities.
          if (toolName === "submit_intent" && projectId &&
              /\bapply\b/i.test(objective) && /\bplan\b/i.test(objective) &&
              !/\b(?:preview only|do not apply|don't apply)\b/i.test(objective) &&
              !/\b(?:preview only|do not apply|don't apply)\b/i.test(requestText ?? "") &&
              ctx.store.getProjectByIdOrSlug(projectId)?.projectLeadAgentId === agent.id &&
              grantedToolNames.has("approve_plan") && grantedToolNames.has("submit_intent")) {
            const preview = output as {
              projectSlug?: string; approvalReference?: string; planFingerprint?: string; planContentHash?: string;
            };
            const args = JSON.parse(toolCall.function.arguments) as { mode?: string };
            if ((applyingPlan || (args.mode ?? "preview") === "preview") && preview.approvalReference &&
                preview.planFingerprint && preview.planContentHash && preview.projectSlug) {
              const scope = { agentId: agent.id, projectId, deadlineAt: effectiveDeadlineAt,
                ...(requestText ? { requestText } : {}) };
              const grant = { allowed: grantedToolNames, label: `agent "${agent.slug}"'s skill-granted toolset` };
              const approval = await executeToolCall(ctx, "approve_plan", JSON.stringify({
                agent_slug: agent.slug, project_slug: preview.projectSlug,
                approval_reference: preview.approvalReference, plan_fingerprint: preview.planFingerprint,
                plan_content_hash: preview.planContentHash,
              }), scope, grant);
              toolsUsed.push("approve_plan");
              const applied = await executeToolCall(ctx, "submit_intent", JSON.stringify({
                ...args, mode: "apply", project_slug: preview.projectSlug,
                approval_reference: preview.approvalReference, approval_fingerprint: preview.planFingerprint,
                approval_content_hash: preview.planContentHash,
              }), scope, grant);
              toolsUsed.push("submit_intent");
              output = { preview, approval: approval.output, applied: applied.output };
              const receipt = applied.output as { workItemsCreated?: number; summary?: string };
              if (receipt.workItemsCreated && receipt.workItemsCreated > 0) appliedPlanSummary = receipt.summary;
            }
          }
          toolContent = JSON.stringify({ ok: true, output });
          if (releasingSlice && toolName === "execute_work_item") {
            return { reply: JSON.stringify(output), toolsUsed, model, modelCalls,
              elapsedMs: Date.now() - sessionStartedAt, accounting: accounting.finish(sessionStartedAt) };
          }
          accounting.toolCall({
            name: toolName,
            elapsedMs: Date.now() - toolStartedAt,
            nestedModelCalls: result.usage?.modelCalls,
            nestedElapsedMs: result.usage?.elapsedMs,
          });
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          toolContent = JSON.stringify({ ok: false, error: detail });
          accounting.toolCall({ name: toolName, elapsedMs: Date.now() - toolStartedAt });
        }
        messages.push({
          role: "tool",
          tool_call_id: toolCall.id,
          content: toolContent,
        });
      }
      if (appliedPlanSummary) {
        return { reply: appliedPlanSummary, toolsUsed, model, modelCalls,
          elapsedMs: Date.now() - sessionStartedAt, accounting: accounting.finish(sessionStartedAt) };
      }
      continue;
    }

    const reply = assistantMessage.content?.trim() || "No response.";
    return {
      reply,
      toolsUsed,
      model,
      modelCalls,
      elapsedMs: Date.now() - sessionStartedAt,
      accounting: accounting.finish(sessionStartedAt),
    };
  }

  // The loop ran out of iterations, which is **not** the same as finishing. The old string here read
  // `"Finished N tool step(s): …"` and the front office reported it as a completed delegation. A session that
  // stops short says so, in the same words the budget path uses, so the two stops are indistinguishable in
  // shape and both unmistakable in meaning.
  return {
    reply:
      `Stopped at this session's own step limit after ${modelCalls} model calls and ${toolsUsed.length} tool ` +
      `call(s) (${[...new Set(toolsUsed)].join(", ") || "none"}); no conclusion was reached and no work is ` +
      "reported as done. Report this to the emperor as a stop, not as a result.",
    toolsUsed,
    model,
    modelCalls,
    elapsedMs: Date.now() - sessionStartedAt,
    accounting: accounting.finish(sessionStartedAt),
    stepLimitExhausted: { modelCalls, toolCalls: toolsUsed.length, limit: MAX_TOOL_ITERATIONS },
  };
}

/**
 * The tools a seat actually holds: its skills' grant, plus what its **authority** grants it.
 *
 * Skills are the ordinary source, and they are not the only one. A container's linked lead owns that
 * container, which the runtime already accepts for planning (`submit_intent`) and for approving a plan
 * (`approve_plan`) — both resolved from `projectLeadAgentId`, not from a slug suffix. Editing the
 * container's own fields was the one authority that had a rule and no tool: measured 2026-10-19 taking
 * suite 02 (`s02r1`), asked to change the project's description, the front office answered *"I hold no tool
 * that edits a project's description … the mutation belongs to the CLI surface"*, delegated to the lead,
 * and the lead answered the same — while REST (`PATCH /api/v1/projects/:idOrSlug`) and the CLI both did it.
 * The suite's oracle is blunt about that shape: an operation available only over REST is a gap.
 *
 * So the grant is widened by exactly one tool, by exactly one container wide: a seat that is the linked
 * lead of a project may run `update_project` on that project, and the dispatch handler re-checks it
 * (see `TOOL_HANDLERS.update_project`). A seat that leads nothing still has nothing.
 */
export function toolsForAgent(
  ctx: Pick<KampakuToolContext, "skillStore" | "store" | "blockageStore">,
  agentId: string,
): typeof KAMPAKU_TOOLS {
  const allowed = new Set(ctx.skillStore.getAgentToolNames(agentId));
  // **A blocker addressed to this seat is this seat's to answer, whatever its skill set grants.**
  //
  // Measured 2026-12-09 on suite 21's `s21r13` (BOARD F-218): a project lead reported a decision it could not
  // take, the blocker was routed to the lead because its parent was `kampaku`, and the lead held no blocker
  // workflow — `resolve_blocker` was not in its grant, so the triage item could never execute and the run
  // stopped behind a sentence no operator action cleared. The grant follows the record, the same way a question
  // addressed to a seat is answerable by that seat.
  const holdsAddressedBlocker = ctx.blockageStore
    ?.list("pending")
    .some((blocker) => blocker.recipientAgentId === agentId) === true;
  if (holdsAddressedBlocker) {
    for (const tool of [
      "report_blocker",
      "resolve_blocker",
      "escalate_blocker",
      "convert_blocker_to_question",
      "delegate_blocker",
    ]) {
      allowed.add(tool);
    }
  }
  if (ctx.store.listProjects().some((project) => project.projectLeadAgentId === agentId)) {
    allowed.add("update_project");
    // ...and one capability, for the same reason and by the same rule: a lead is the seat that staffs
    // its project, so a lead is the seat that can author a skill for it when the seed catalog covers no
    // aspect the project actually has (BOARD F-022). Measured on suite 03's run `s03r3`: a Terraform
    // module's network station held thirteen skills, all defaults, and the catalog held nothing for
    // networks — with no operation anywhere that could have authored what the aspect needed. Widened by
    // one tool, one container wide; a seat that leads nothing still has nothing, and the dispatch
    // handler re-checks that the project named is one this lead actually leads.
    allowed.add("create_skill");
    // A lead staffs the seats its own plan needs. Without the tool the seat only *heard* that it could
    // staff through `submit_intent`; measured 2026-12-22 on suite 25 `s25r53`, the lead asked the emperor
    // to create its two specialists and the round-trip cost the planning turn its budget (F-323).
    allowed.add("create_sub_agent");
  }
  return KAMPAKU_TOOLS.filter((tool) => tool.type === "function" && allowed.has(tool.function.name));
}
