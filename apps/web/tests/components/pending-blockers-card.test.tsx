import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { AgentBlockage } from "@/lib/types";
import { PendingBlockers } from "@/components/execution/pending-blockers-card";

vi.mock("@/lib/api", () => ({
  listBlockers: vi.fn(),
  resolveBlocker: vi.fn(),
}));

const blocker: AgentBlockage = {
  id: "blocker-1",
  description: "Missing credentials",
  status: "pending",
  reportedByAgentId: "lead-id",
  recipientAgentId: "lead-id",
  reportedByAgentSlug: "lead",
  recipientAgentSlug: "lead",
  escalationPathSlugs: ["lead"],
  createdAt: "2026-12-02T12:00:00.000Z",
};

describe("PendingBlockers", () => {
  it("explains when a blocker is assigned back to its reporter", () => {
    render(<PendingBlockers initialBlockers={[blocker]} />);

    expect(screen.getByText(/Assigned back to the reporter for self-resolution/)).toBeInTheDocument();
    expect(screen.queryByText("Awaiting resolution or escalation from the superior.")).not.toBeInTheDocument();
  });

  it("continues to explain ordinary superior triage", () => {
    render(
      <PendingBlockers
        initialBlockers={[
          {
            ...blocker,
            reportedByAgentId: "worker-id",
            reportedByAgentSlug: "worker",
            recipientAgentId: "lead-id",
            escalationPathSlugs: ["worker", "lead"],
          },
        ]}
      />,
    );

    expect(screen.getByText("Awaiting resolution or escalation from the superior.")).toBeInTheDocument();
  });
});
