import { describe, expect, it } from "vitest";
import {
  renderDurableState,
  resolveLeadSlug,
  snapshotForPrompt,
  type DurableStateSnapshot,
} from "../../src/agents/runtime/durable-state.js";
import { createProject } from "../../src/application/projects.js";
import { createTestContext } from "../helpers/test-context.js";

/**
 * The block exists because the agent refused to plan for four consecutive turns, citing a planning
 * blocker by id, while that blocker was **gone from every durable store** and the agent made **no tool
 * call** to check. It was quoting its own earlier reply, which the conversation replays as history.
 *
 * So the two properties that matter are: the block carries the real entities, and it states that it
 * outranks anything the model remembers saying.
 */
/**
 * **A description changed outside the conversation is read, not remembered.**
 *
 * Measured 2026-12-10 on suite 02's `s02r20`: after `projects update intake-demo --description
 * EVAL-SURFACE-MARKER-3`, the next chat turn answered `EVAL-SURFACE-MARKER-2` from the conversation's
 * history; the turn after caught up. The block is the turn's ground truth, so it must carry the current
 * description rather than only the slug and id (BOARD F-244).
 */
describe("the active project's current description", () => {
  it("renders the description read from the store, so an external mutation is not answered from memory", () => {
    const text = renderDurableState({
      activeProject: { slug: "intake-demo", id: "cd505eee", description: "EVAL-SURFACE-MARKER-3" },
      projects: [],
      agents: [],
      questionsAwaitingEmperor: 0,
      questionsAwaitingAgent: 0,
      pendingBlockers: 0,
      workItemsByProject: {},
      openGates: [],
    });
    expect(text).toContain("EVAL-SURFACE-MARKER-3");
    expect(text).toMatch(/current description/i);
  });

  it("reads the description from the store at the start of the turn, after an external update", () => {
    const context = createTestContext("kampaku-durable-description-");
    try {
      const project = createProject(context.store, {
        slug: "intake-demo",
        name: "Intake Demo",
        status: "active",
        description: "EVAL-SURFACE-MARKER-2",
      } as never);
      context.store.updateProject(project.id, { description: "EVAL-SURFACE-MARKER-3" });
      const snapshot = snapshotForPrompt(context.toolContext, project.id);
      expect(snapshot.activeProject?.description).toBe("EVAL-SURFACE-MARKER-3");
      expect(renderDurableState(snapshot)).toContain("EVAL-SURFACE-MARKER-3");
    } finally {
      context.cleanup();
    }
  });
});

describe("renderDurableState", () => {
  const snapshot = (overrides: Partial<DurableStateSnapshot> = {}): DurableStateSnapshot => ({
    activeProject: null,
    projects: [],
    agents: [],
    questionsAwaitingEmperor: 0,
    questionsAwaitingAgent: 0,
    pendingBlockers: 0,
    workItemsByProject: {},
    workItems: [
      { id: "7422ac2b", status: "done", title: "Leaf B — CLI wiring: argparse create/resolve subcommands in src/app.py with test updates" },
      { id: "0916e1e0", status: "done", title: "Fix server.js URL validation error and pass Node test suite" },
      { id: "715b4950", status: "cancelled", title: "Add Node.js HTTP server component — slice 1" },
    ],
    openGates: [],
    ...overrides,
  });

  /**
   * The gates themselves, not a count of them.
   *
   * Measured 2026-09-25 in the suite-05 run: with four gates open, the front office told the operator
   * *"No decisions are currently tracked in the factory"* and then asked them to supply a question id.
   * The block carried only the count, and no tool on its allowlist can enumerate questions, so there was
   * nothing to read (BOARD F-050).
   */
  it("renders each open gate with its id, its asker and the decision being asked for", () => {
    const text = renderDurableState(
      snapshot({
        questionsAwaitingEmperor: 1,
        questionsAwaitingAgent: 1,
        openGates: [
          {
            id: "gate-1",
            asker: "intent-demo-lead",
            audience: "emperor",
            project: "intent-demo",
            prompt: "Which improvement do you want first?",
          },
          {
            id: "gate-2",
            asker: "kampaku-qa",
            audience: "agent",
            project: null,
            prompt: "Is the fixture frozen?",
          },
        ],
      }),
    );

    expect(text).toContain("Open gates");
    expect(text).toContain("gate-1 [intent-demo-lead → emperor, intent-demo] Which improvement do you want first?");
    expect(text).toContain("gate-2 [kampaku-qa → agent] Is the fixture frozen?");
    // And the rule the run measured the absence of: the reader must not ask for an id it was given, nor
    // claim nothing is pending while the list is non-empty.
    expect(text).toMatch(/answer from that list by id/i);
    expect(text).toMatch(/never say that nothing is pending/i);
    expect(text).toMatch(/Do not ask a question that is already open above/i);
  });

  it("states the count it withheld rather than dropping gates silently", () => {
    const gates = Array.from({ length: 7 }, (_, index) => ({
      id: `gate-${index + 1}`,
      asker: "intent-demo-lead",
      audience: "emperor" as const,
      project: "intent-demo",
      prompt: `Decision ${index + 1}?`,
    }));
    const text = renderDurableState(snapshot({ questionsAwaitingEmperor: 7, openGates: gates }));

    expect(text).toContain("gate-5");
    expect(text).not.toContain("gate-6");
    expect(text).toContain("…and 2 more, not shown here.");
  });

  it("states the precedence rule explicitly, so a stale claim cannot outrank the stores", () => {
    const text = renderDurableState(snapshot());
    expect(text).toContain("THIS BLOCK WINS");
    expect(text).toContain("do not repeat the earlier claim");
  });

  it("tells the model to check here before claiming something is blocked or missing", () => {
    const text = renderDurableState(snapshot());
    expect(text).toContain("check it here first");
    expect(text).toContain("call a tool to read it");
  });

  it("lists the projects that exist, with their lead and repository count", () => {
    const text = renderDurableState(
      snapshot({
        projects: [{ slug: "voice-language-trainer", status: "planning", lead: null, repositories: 1 }],
        workItemsByProject: { "voice-language-trainer": 0 },
      }),
    );
    expect(text).toContain("voice-language-trainer [planning] lead=none repositories=1 workItems=0");
  });

  it("says (none) rather than printing an empty list", () => {
    expect(renderDurableState(snapshot())).toContain("Projects:\n  (none)");
  });

  it("reports the pending counts, which is what the stale blocker claim contradicted", () => {
    const text = renderDurableState(snapshot({ pendingBlockers: 0 }));
    expect(text).toContain("Pending blockers: 0.");
    expect(text).toContain("Pending questions: 0 total.");
  });

  it("splits questions awaiting the emperor from questions awaiting an agent", () => {
    const text = renderDurableState(snapshot({ questionsAwaitingEmperor: 1, questionsAwaitingAgent: 2 }));
    expect(text).toContain("Pending questions: 3 total.");
  });

  /**
   * The first baseline run failed here. Asked `what teams exist`, the block had no answer, the agent
   * called no tool, and it invented a five-role web roster while nine agents existed (BOARD F-025). A
   * question about the staff is as ordinary as one about projects, so the block carries both.
   */
  it("lists the agents that exist, with who they report to", () => {
    const text = renderDurableState(
      snapshot({
        agents: [
          { slug: "kampaku-manager", parent: "kampaku", source: "bootstrap" },
          { slug: "kampaku", parent: null, source: "builtin" },
        ],
      }),
    );

    expect(text).toContain("Agents: 2 total.");
    expect(text).toContain("kampaku-manager (reports to kampaku)");
    expect(text).toContain("kampaku (top level)");
  });

  it("says (none) for agents rather than printing an empty list", () => {
    expect(renderDurableState(snapshot())).toContain("Agents: 0 total.");
  });

  /**
   * Baseline run 2 created `intake-demo` with `lead=none` and called it "created successfully". The
   * tool now refuses to create one (see `create-project.test.ts`), and this is the second half: if an
   * unowned container exists by any other path, the block says so instead of letting it look open.
   */
  it("names a container with no accountable owner as not an open work order", () => {
    const text = renderDurableState(
      snapshot({
        projects: [
          { slug: "intake-demo", status: "planning", lead: null, repositories: 1 },
          { slug: "kampaku", status: "active", lead: "kampaku-manager", repositories: 4 },
        ],
        workItemsByProject: { "intake-demo": 0, kampaku: 0 },
      }),
    );

    expect(text).toMatch(/not an open work order: intake-demo/);
    expect(text).toMatch(/link a lead before treating the work order as open/i);
    // Only the unowned one is named, not the whole list.
    expect(text).not.toMatch(/not an open work order: intake-demo, kampaku/);
  });

  /**
   * Measured in run 7: the block rendered `lead=fdf2b892-382f-46cd-b12f-ab3e437e8f9d` and the reply
   * echoed that uuid as the project's owner, because it was the only form the block offered. An
   * operator cannot confirm an opaque id.
   */
  it("renders the lead as a slug when the agent is resolvable", () => {
    const agentStore = { getAgentBySlugOrId: () => ({ slug: "kampaku-manager" }) };
    const resolved = resolveLeadSlug(agentStore, "fdf2b892-382f-46cd-b12f-ab3e437e8f9d");

    expect(resolved).toBe("kampaku-manager");
    expect(resolved).not.toContain("-".repeat(1) + "382f");
  });

  it("falls back to the id rather than dropping the owner when it cannot be resolved", () => {
    // A stale id is still better than `lead=none`: it says a lead is recorded, and the unowned-container
    // rule must not fire for a project that has one.
    const agentStore = { getAgentBySlugOrId: () => undefined };
    expect(resolveLeadSlug(agentStore, "fdf2b892-382f-46cd-b12f-ab3e437e8f9d")).toBe(
      "fdf2b892-382f-46cd-b12f-ab3e437e8f9d",
    );
  });

  /**
   * F-041: the block listed every project and said nothing about which one "this project" meant.
   *
   * Measured in the suite-03 run: asked *"what aspects of this project did you staff for?"* against a
   * conversation scoped to `s3-infra`, the reply answered about `kampaku` — a different project. A pronoun
   * with no referent in the authoritative block gets resolved by guessing.
   */
  it("names the project the conversation is about, so a pronoun has a referent", () => {
    const text = renderDurableState(
      snapshot({
        activeProject: { slug: "s3-infra", id: "f4a663fe-0000-4000-8000-000000000000" },
        projects: [
          { slug: "s3-infra", status: "planning", lead: "infra-lead", repositories: 1 },
          { slug: "kampaku", status: "active", lead: "kampaku-manager", repositories: 4 },
        ],
        workItemsByProject: { "s3-infra": 0, kampaku: 0 },
      }),
    );

    expect(text).toContain("This conversation is about project s3-infra");
    // And it is named before the list, so the list reads as context rather than as a menu to choose from.
    expect(text.indexOf("This conversation is about project s3-infra")).toBeLessThan(
      text.indexOf("s3-infra [planning]"),
    );
  });

  it("says explicitly when no project is bound, instead of leaving a pronoun resolvable", () => {
    const text = renderDurableState(
      snapshot({ projects: [{ slug: "kampaku", status: "active", lead: null, repositories: 1 }] }),
    );

    expect(text).toContain("This conversation is not scoped to a project");
    expect(text).toMatch(/ask which one/);
    expect(text).not.toMatch(/This conversation is about project/);
  });

  it("stays silent when every container has an owner", () => {
    const text = renderDurableState(
      snapshot({
        projects: [{ slug: "kampaku", status: "active", lead: "kampaku-manager", repositories: 4 }],
        workItemsByProject: { kampaku: 0 },
      }),
    );

    expect(text).not.toMatch(/accountable owner/i);
  });

  it("requires an inventory answer to come from the block or a tool, never from recollection", () => {
    const text = renderDurableState(snapshot());
    expect(text).toMatch(/never from recollection/i);
    expect(text).toMatch(/read it with a tool or say that you have not read it/i);
  });
});

describe("durable state — shipment and work-item status truth (suite 25 beat 14)", () => {
  const base = (overrides: Partial<DurableStateSnapshot> = {}): DurableStateSnapshot => ({
    activeProject: { slug: "shorturl", id: "p1", description: "shorturl" },
    projects: [{ slug: "shorturl", status: "planning", lead: "shorturl-lead", repositories: 1 }],
    agents: [],
    questionsAwaitingEmperor: 0,
    questionsAwaitingAgent: 0,
    pendingBlockers: 0,
    workItemsByProject: { shorturl: 21 },
    workItemStatusByProject: { shorturl: { done: 4, cancelled: 3, todo: 1, blocked: 0, in_progress: 0 } },
    shipments: [{
      project: "shorturl",
      id: "ship-1",
      versionRef: "refs/tags/kampaku-ship-20261215T143335Z-546a411",
      commitSha: "546a411d298299312316a1fba751e20ed5920f4e",
      label: "shorturl-node@1.0.0",
      status: "not_shippable",
      reason: "working tree differs from shipped commit 546a411: server.js (modified)",
      commands: ["make check (README.md fenced block 1): ok"],
      checks: ["make check: ok"],
      missing: [],
      deferred: [],
      unsure: [],
    }],
    workItems: [
      { id: "7422ac2b", status: "done", title: "Leaf B — CLI wiring: argparse create/resolve subcommands in src/app.py with test updates" },
      { id: "0916e1e0", status: "done", title: "Fix server.js URL validation error and pass Node test suite" },
      { id: "715b4950", status: "cancelled", title: "Add Node.js HTTP server component — slice 1" },
    ],
    openGates: [],
    ...overrides,
  });

  it("renders the latest shipment, its status/reason, documented commands and the work-item status split", () => {
    const text = renderDurableState(base());
    expect(text).toContain("Shipments");
    expect(text).toContain("kampaku-ship-20261215T143335Z-546a411");
    expect(text).toContain("not_shippable");
    expect(text).toContain("server.js (modified)");
    expect(text).toContain("make check (README.md fenced block 1): ok");
    expect(text).toMatch(/done=4/);
    expect(text).toMatch(/cancelled=3/);
    expect(text).toMatch(/never say there is no shipment/i);
    expect(text).toMatch(/do not attribute other test commands to the shipment record/i);
    expect(text).toMatch(/do not say all tests pass or all tests passing for/i);
    expect(text).toMatch(/Do not describe Makefile targets or README content beyond/i);
    expect(text).toContain("Leaf B — CLI wiring");
    expect(text).toContain("Fix server.js URL validation error");
    expect(text).toMatch(/0916e1e0 \[done\]/);
  });
});
