import { describe, expect, it, vi } from "vitest";
import type { AgentBlockageRecord } from "../../src/persistence/blockage-store.js";
import type { KampakuToolContext } from "../../src/agents/runtime/tools/index.js";
import { executeReportBlocker } from "../../src/agents/runtime/tools/report-blocker.js";

describe("report_blocker", () => {
  it("tells a sole seat to self-resolve and explains the escalation path", () => {
    const record: AgentBlockageRecord = {
      id: "blocker-1",
      reportedByAgentId: "lead",
      recipientAgentId: "lead",
      description: "Missing credentials",
      status: "pending",
      escalationPath: ["lead"],
      createdAt: new Date().toISOString(),
    };
    const blockageStore = { report: vi.fn(() => record) };
    const result = executeReportBlocker(
      { blockageStore } as unknown as KampakuToolContext,
      { agent_slug: "lead", description: record.description },
    );

    expect(result.message).toContain("No separate superior seat can triage this blocker");
    expect(result.message).toContain("assigned to you for self-resolution");
    expect(result.message).toContain("escalate it to Kampaku");
  });

  it("reports normal blockers to the direct superior", () => {
    const record: AgentBlockageRecord = {
      id: "blocker-2",
      reportedByAgentId: "worker",
      recipientAgentId: "lead",
      description: "Missing credentials",
      status: "pending",
      escalationPath: ["worker", "lead"],
      createdAt: new Date().toISOString(),
    };
    const blockageStore = { report: vi.fn(() => record) };
    const result = executeReportBlocker(
      { blockageStore } as unknown as KampakuToolContext,
      { agent_slug: "worker", description: record.description },
    );

    expect(result.message).toContain("reported to the agent's direct superior");
  });
});
