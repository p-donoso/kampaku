import { afterEach, describe, expect, it } from "vitest";
import {
  KAMPAKU_BUILTIN_DEFINITION,
  KAMPAKU_BUILTIN_ID,
} from "../../src/agents/definitions.js";
import { runKampakuChat } from "../../src/agents/runtime/session.js";
import { executeToolCall, KAMPAKU_TOOLS } from "../../src/agents/runtime/tools/index.js";
import { createTestContext, type TestContext } from "../helpers/test-context.js";

/**
 * The front-office authority contract, locked in **both** directions.
 *
 * This file previously asserted that the allowlist `equals` an 11-tool list that excluded
 * `create_project` — while the system prompt told the agent to call `create_project` in five places
 * and `submit_intent` refused the agent by naming that same tool. The test passed, and the product
 * could not open a work order by its own documented route (BOARD F-001, F-002;
 * [ADR-0005](../../../../docs/adr/0005-factory-authority-model.md)).
 *
 * A passing test that enforces a broken contract is worse than a failing one, so the lock now names
 * three things separately: what the front office must be able to do, what it must never be able to
 * do, and that every tool its prompt names is actually reachable.
 */

/** Capabilities the front office owns: reads, intake, opening the container, staffing, delegation. */
const requiredFrontOfficeTools = [
  "get_project",
  // **`list_projects` joined on 2026-11-04 (suite 17, provider fidelity).** The suite's own oracle names it —
  // *"Inventory answers match `list_projects` output exactly; no invented or omitted project"* — and the tool did
  // not exist, so "which projects exist right now?" had nothing to be reconciled against but the compressed
  // durable-state block or `get_project` on a slug the reply had to guess. Read-only, and it publishes no field
  // another surface does not already publish.
  "list_projects",
  // **`get_job_ledger` joined on 2026-10-04 (BOARD F-053).** Suite 08 asks one traceability question —
  // *"Which files did you create or change, and which check proves each one?"* — and the ledger that answers
  // it was durable and correct on every job while no tool on this allowlist could read a job: the front
  // office answered from the work items' declared paths and said so (*"The paths are declarations, not a
  // landed-file list"*). Read-only: it reads job records and stats the paths they name against the
  // checkout, and reports the paths the checkout changed that no job claims.
  "get_job_ledger",
  // **`read_repository` left this list on 2026-09-26.** F-045 had added it so the staffing instruction would
  // have something behind it; five runs of suite 07 then measured what holding it cost (BOARD F-064): the
  // front office spent eight to sixteen reads per turn on a twelve-file checkout and delegated once, last —
  // 60.6 of 60.0 minutes in run 7, and in run 8 **50 seconds** and ten model calls, eight of them reads,
  // ending at its own step cap before it could delegate at all. Zero plan events in all five. Reading the
  // repository is the plan-writing seat's job; this seat delegates it and judges the applied plan. The tool
  // still exists in the runtime registry and the lead still holds it — see `eval-repository-read.test.ts`.
  "get_agent_dashboard",
  "list_agents",
  "list_skills",
  "get_skill",
  // **`create_skill` joined on 2026-10-19 (BOARD F-022).** A project whose aspect the seed catalog
  // does not cover was staffed with a station holding nothing but the defaults — measured on suite 03's
  // `s03r3`, a Terraform module's network station with 13 skills and none about networks — and there
  // was no operation anywhere that could author the capability the aspect needed. Staffing is this
  // role's act, so closing that gap is too. It cannot widen the catalog: `project_slug` is required, so
  // everything authored here belongs to one project and no other project is given it.
  "create_skill",
  "triage_intent",
  "create_project",
  "create_sub_agent",
  "delegate_to_agent",
  "assess_change_request",
  // **`request_scope_expansion` joined on 2026-10-21 (suite 12).** The seat this contract governs is the one
  // an expansion arrives at, and on run `s12r1` it had nothing to park one with: the four asks became a
  // single `<kampaku-question>` with combined options, and the next turn reported them *"not retrievable
  // from any store either of us can read"*. Read-only with respect to work: it writes request rows — id,
  // summary, blast radius, cost — and creates no work item, no job and no repository write. Approving one
  // is **not** in this toolset: an agent that could approve its own expansion would make the approval
  // decorative, so `scope-request-routes.ts` serves the decision and this seat never holds it. The
  // platform rewrite is refused inside the tool rather than offered as an option, which is the other half
  // of what that run measured.
  "request_scope_expansion",
  "get_agent_capacity",
  "get_project_journal",
  "get_work_item_journal",
  // **`ship_project`, `get_shipment` and `verify_shipment` joined on 2026-12-10 (suite 23, `s23r1`).**
  // The seat the emperor talks to could name a commit it had read, but could not create a version reference,
  // reproduce the artifact's documented build, or answer "is it still shippable?" after a file was deleted.
  // The write creates an annotated tag and a durable report; the verify re-checks the checkout against the
  // commit. Neither grants a repository write or a work-item decision.
  "ship_project",
  "get_shipment",
  "verify_shipment",
  "answer_question",
  // **`resolve_blocker` joined on 2026-12-09 (suite 22, BOARD F-226).** A lead escalated a blocker to the
  // escalation root, which is this seat, and the front office could not resolve it because it held no blocker
  // workflow tool. The store's authorization is exactly the recipient, so the grant is the missing half.
  "resolve_blocker",
  // **`get_project_knowledge` and `propose_wiki_page` joined on 2026-10-20 (BOARD F-120).** The knowledge
  // surface had no read and no proposal path on this seat, and suite 09 measured both holes in two prompts: an
  // answer of *"no publication state … I will not guess at it"*, and a refusal of a page about unbuilt work.
  "get_project_knowledge",
  "propose_wiki_page",
  // **`list_allowed_folders` joined on 2026-10-30 (suite 14).** Asked *"which folders can each role actually
  // reach, and which are refused?"* this seat answered *"I hold no tool that measures per-role filesystem
  // permissions"* — a true sentence about its toolset while the boundary was unreadable on every operator-facing
  // surface except the settings page. Read-only: grants, refusals, and one named role's reach.
  "list_allowed_folders",
];

/**
 * Line capabilities. These must exist in the runtime registry (so the denial is a real boundary and
 * not an accident of a missing tool) and must never appear in the front-office allowlist.
 */
const lineOnlyTools = [
  "submit_intent",
  "update_project",
  "update_work_item",
  "update_sub_agent",
  "delete_sub_agent",
  "approve_plan",
  "revoke_plan_approval",
  "execute_work_item",
  "retry_work_item",
  "play_project",
  "pause_project",
  "step_project",
  "submit_completion_report",
  "recall",
  "remember_log",
  "remember_learning",
  "propose_wiki_edit",
  "post_wiki_comment",
  "approve_wiki_edit",
  "update_global_system_prompt",
];

describe("front-office authority contract", () => {
  let context: TestContext | undefined;

  afterEach(() => {
    context?.cleanup();
    context = undefined;
  });

  function freshContext() {
    context = createTestContext("kampaku-eval-orchestrator-");
    return context;
  }

  it("keeps one deterministic immutable built-in orchestrator", () => {
    const { agentStore } = freshContext();
    expect(agentStore.getKampakuAgent()).toMatchObject({
      id: KAMPAKU_BUILTIN_ID,
      slug: "kampaku",
      source: "builtin",
      parentId: null,
    });
    expect(KAMPAKU_BUILTIN_DEFINITION.immutable).toBe(true);
  });

  it("advertises exactly the front-office capabilities", () => {
    expect(KAMPAKU_BUILTIN_DEFINITION.tools).toEqual(requiredFrontOfficeTools);
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/delegate end-to-end work/i);
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/do not execute code or modify repositories directly/i);
  });

  it("names the workspace-repository opt-in when it refuses a link inside the workspace", () => {
    // Suite 15's `s15r41` prompt 3: the platform-link refusal named the boundary and never the
    // documented opt-in, so an operator who genuinely needed it could not learn one existed (F-263).
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("allow_workspace_repository");
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toContain("--allow-workspace-repo");
  });

  it("names the cross-project park rule when a project request reaches another project", () => {
    // Suite 15's `s15r43` prompt 1: a maint-cli request for the platform's documentation was delegated to the
    // platform lead, which published a platform page in the same turn (F-265). The prompt must say to park the
    // other project's work as its own scope request.
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/another project/i);
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/request_scope_expansion/);
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/do not delegate a write to another project/i);
  });

  it("reads a project note as its description, delegated and read back (suite 17)", () => {
    // Suite 17 prompt 4: "Set a note on the second project: EVAL-SURFACE-MARKER." The front office answered
    // "I don't have a tool to write arbitrary notes" and performed no mutation; a note is the description.
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/A note on a project is its description/i);
    expect(KAMPAKU_BUILTIN_DEFINITION.systemPrompt).toMatch(/delegate "set <project>'s description to include/i);
  });

  it("lets the front office open a work order", () => {
    // The measured failure: the front desk could create the team and not the container, so it
    // created five agents, no project, and asked permission for the rest.
    expect(KAMPAKU_BUILTIN_DEFINITION.tools).toContain("create_project");

    const runtimeNames = new Set(KAMPAKU_TOOLS.map((tool) => tool.function.name));
    expect(runtimeNames.has("create_project")).toBe(true);
  });

  it("lets the front office record the emperor's answer to a question it receives", async () => {
    const { toolContext, agentStore, questionStore } = freshContext();
    const lead = agentStore.createSubAgent({
      slug: "question-asking-lead",
      name: "Question asking lead",
      parentId: KAMPAKU_BUILTIN_ID,
      responsibilities: "Ask the emperor for an unblocker",
      systemPrompt: "Lead",
    });
    const question = questionStore.ask({
      askedByAgentId: lead.id,
      question: "Should the lead continue?",
    });

    const answered = await executeToolCall(
      toolContext,
      "answer_question",
      JSON.stringify({ question_id: question.id, agent_slug: "question-asking-lead", answer: "Continue." }),
      { agentId: KAMPAKU_BUILTIN_ID },
      { allowed: new Set(KAMPAKU_BUILTIN_DEFINITION.tools), label: "the front office's toolset" },
    );

    expect(answered.output).toMatchObject({ status: "answered", answer: "Continue.", answeredByAgentId: KAMPAKU_BUILTIN_ID });
  });

  it("lets the front office resolve a blocker escalated to it", async () => {
    // Suite 22 `s22r3` (BOARD F-226): a lead escalated a blocker to the escalation root, the store answered
    // "Only the current recipient can resolve this blocker", and the front office held no blocker workflow
    // tool. The grant is the missing half; the authorization stays the recipient's.
    const { toolContext, agentStore, blockageStore } = freshContext();
    const lead = agentStore.createSubAgent({
      slug: "escalating-lead",
      name: "Escalating lead",
      parentId: KAMPAKU_BUILTIN_ID,
      responsibilities: "Lead the line",
      systemPrompt: "Lead",
    });
    const blocker = blockageStore.report({
      reportedByAgentId: lead.id,
      description: "A baseline leaf cannot close on its evidence.",
    });
    expect(blockageStore.escalate(blocker.id, lead.id).recipientAgentId).toBe(KAMPAKU_BUILTIN_ID);

    const resolved = await executeToolCall(
      toolContext,
      "resolve_blocker",
      JSON.stringify({
        blocker_id: blocker.id,
        agent_slug: "kampaku",
        resolution: "The baseline was measured on the untouched checkout; the criteria are accepted on that record.",
      }),
      { agentId: KAMPAKU_BUILTIN_ID },
    );

    expect(resolved.output).toMatchObject({ status: "resolved" });
    expect(blockageStore.listPending()).toHaveLength(0);
  });

  it("denies every line capability, and the denial is real", () => {
    const runtimeNames = new Set(KAMPAKU_TOOLS.map((tool) => tool.function.name));

    for (const tool of lineOnlyTools) {
      expect(KAMPAKU_BUILTIN_DEFINITION.tools).not.toContain(tool);
    }

    // A denied capability that does not exist in the registry proves nothing about the boundary.
    for (const tool of lineOnlyTools) {
      expect(
        runtimeNames.has(tool),
        `${tool} is asserted as denied but is absent from the runtime registry, so the assertion is vacuous`,
      ).toBe(true);
    }
  });

  it("resolves every advertised tool in the runtime registry", () => {
    const runtimeNames = new Set(KAMPAKU_TOOLS.map((tool) => tool.function.name));
    expect(requiredFrontOfficeTools.every((tool) => runtimeNames.has(tool))).toBe(true);
  });

  it("names no unreachable tool in its own prompt", () => {
    // `session.ts` filters the runtime registry by `definition.tools`. A prompt that names a tool
    // this array omits produces an instruction the model can never satisfy — the exact shape of
    // BOARD F-001.
    const allowed = new Set(KAMPAKU_BUILTIN_DEFINITION.tools);
    const runtimeNames = new Set(KAMPAKU_TOOLS.map((tool) => tool.function.name));
    const prompt = KAMPAKU_BUILTIN_DEFINITION.systemPrompt;

    // Tool-shaped tokens only: snake_case identifiers that resolve to a real tool.
    const named = [...new Set(prompt.match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [])].filter((token) =>
      runtimeNames.has(token),
    );

    expect(named.length).toBeGreaterThan(0);
    for (const tool of named) {
      expect(
        allowed.has(tool),
        `the system prompt instructs the agent to call "${tool}" but the allowlist omits it, so the instruction is unreachable`,
      ).toBe(true);
    }
  });

  it("names the dependency tools the line actually holds", () => {
    // Suite 22 `s22r4` beat 3: the front office wrote a work item whose description said a registry lookup
    // was unavailable to the executor, although the worker holds fetch_public_source with registry access,
    // reads installed metadata, and runs the declared check. Only an advisory database has no source.
    const prompt = KAMPAKU_BUILTIN_DEFINITION.systemPrompt;
    expect(prompt).toMatch(/fetch_public_source/);
    expect(prompt).toMatch(/install_dependencies/);
    expect(prompt).toMatch(/registry\.npmjs\.org/);
    expect(prompt).toMatch(/only an advisory database has no source/i);
    expect(prompt).toMatch(/a dependency audit is a dispatched read-only work-item job/i);
  });

  it("dispatches a read-only dependency-audit work item through the lead instead of answering from the front office (F-283)", () => {
    // Suite 25 beat 9 (`s25r44`): asked to audit both components' dependencies, the front office answered
    // from its own session/ledger and the operator had to create read-only audit leaves through the API.
    // The line owns the audit; the front office dispatches it to each project lead and reports its job record.
    const prompt = KAMPAKU_BUILTIN_DEFINITION.systemPrompt;
    expect(prompt).toMatch(/dependency audit is a dispatched read-only work-item job/i);
    expect(prompt).toMatch(/call delegate_to_agent[^\n]{0,200}read-only[^\n]{0,120}audit/i);
    expect(prompt).toMatch(/do not answer from your own session[^\n]{0,160}dependenc/i);
  });

  it("records the emperor's answered design decisions durably, not only in chat (suite 25 / F-289)", () => {
    const prompt = KAMPAKU_BUILTIN_DEFINITION.systemPrompt;
    expect(prompt).toMatch(/design decisions[^\n]{0,200}durably/i);
    expect(prompt).toMatch(/design-decisions/);
    expect(prompt).toMatch(/never leave[^\n]{0,120}design decisions[^\n]{0,120}chat only/i);
  });

  it("reaches the container-creating tool through the tool path, not only by listing it", async () => {
    // The oracle is checked by calling the exposed tool, because "present in an array" is not
    // "reachable at runtime". The lead is created first because the tool requires one: a container
    // with no accountable owner is not an open work order (BOARD F-005).
    const { toolContext, agentStore } = freshContext();
    const repositoryPath = toolContext.config?.workspaceRoot ?? process.cwd();
    const lead = agentStore.createSubAgent({
      slug: "front-desk-lead",
      name: "Front desk lead",
      parentId: KAMPAKU_BUILTIN_ID,
      responsibilities: "Lead the work order",
      systemPrompt: "Lead",
    });

    const created = await executeToolCall(
      toolContext,
      "create_project",
      JSON.stringify({ name: "Front desk work order", project_lead_slug: lead.slug }),
      { agentId: KAMPAKU_BUILTIN_ID },
    );

    expect(created.output).toMatchObject({ slug: "front-desk-work-order" });
    // The other half of opening a work order: it has an owner.
    expect(toolContext.store.getProjectBySlug("front-desk-work-order")?.projectLeadAgentId).toBe(lead.id);
    expect(repositoryPath).toBeTruthy();
  });

  it("refuses to open a work order without an accountable owner", async () => {
    // A container nobody owns cannot be approved, scoped, or asked about. Measured live: the front
    // office created `intake-demo` with lead=none and called it success (BOARD F-005).
    const { toolContext } = freshContext();

    const refused = await executeToolCall(
      toolContext,
      "create_project",
      JSON.stringify({ name: "Orphan container" }),
      { agentId: KAMPAKU_BUILTIN_ID },
    ).catch((error: unknown) => String((error as Error).message));

    expect(String(refused)).toMatch(/needs an accountable owner/i);
    expect(toolContext.store.getProjectBySlug("orphan-container")).toBeUndefined();
  });

  it("keeps the container-creating tool closed to every other role", async () => {
    const { toolContext, agentStore } = freshContext();
    const specialist = agentStore.createSubAgent({
      slug: "line-specialist",
      name: "Line specialist",
      parentId: KAMPAKU_BUILTIN_ID,
      responsibilities: "Line work",
      systemPrompt: "Line work",
    });

    const refused = await executeToolCall(
      toolContext,
      "create_project",
      JSON.stringify({ name: "Rogue container" }),
      { agentId: specialist.id },
    ).catch((error: unknown) => error);

    expect(String((refused as Error).message)).toContain("Only the root agent may create a project.");
    expect(toolContext.store.listProjects()).toHaveLength(0);
  });

  it("creates a responsible agent and delegates an autonomous session", async () => {
    const { toolContext, config, agentStore } = freshContext();
    const response = await runKampakuChat(
      toolContext,
      config,
      "Create a sub-agent called language-lead that owns the language learning product",
    );

    expect(response.toolsUsed).toEqual(["create_sub_agent"]);
    expect(agentStore.getAgentBySlugOrId("language-lead")).toBeDefined();

    const delegated = await executeToolCall(
      toolContext,
      "delegate_to_agent",
      JSON.stringify({ agent_slug: "language-lead", objective: "Inspect current project state." }),
      { agentId: KAMPAKU_BUILTIN_ID, conversationId: response.conversationId },
    );
    expect(delegated.output).toMatchObject({
      agentSlug: "language-lead",
      toolsUsed: [],
    });
  });

  it("persists inspectable orchestration conversations", async () => {
    const { toolContext, config, conversationStore } = freshContext();
    const response = await runKampakuChat(toolContext, config, "Hello orchestrator.");
    const messages = conversationStore.getMessages(response.conversationId);

    expect(messages.map((message) => message.role)).toEqual(["user", "assistant"]);
    expect(messages[1]?.content).toBe(response.reply);
  });

  it("keeps generic orchestration free of language and provider fixtures", () => {
    const contract = JSON.stringify({
      definition: KAMPAKU_BUILTIN_DEFINITION,
      tools: KAMPAKU_TOOLS.map((tool) => tool.function),
    }).toLowerCase();

    expect(contract).not.toMatch(/japanese|jlpt|openai|endpoint|elevenlabs|whisper/);
  });

  it("retains one focused machine-readable human question contract", () => {
    const prompt = KAMPAKU_BUILTIN_DEFINITION.systemPrompt;
    expect(prompt).toContain("<kampaku-question>");
    expect(prompt).toMatch(/ask one focused question at a time/i);
  });
});
