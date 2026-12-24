import { describe, expect, it } from "vitest";
import { missingDesignProposal } from "../../src/agents/runtime/design-reply.js";

describe("design-first replies", () => {
  const request = "Before writing code, propose how the work is staffed and show me how you will verify it.";
  it("requests a repair when only a question is returned", () => {
    expect(missingDesignProposal(request, '<kampaku-question>{"prompt":"Which stack?"}</kampaku-question>')).toBe(true);
  });
  it("accepts a staffing and verification proposal", () => {
    expect(missingDesignProposal(request, "A lead and two specialists will use unit tests and integration checks.")).toBe(false);
  });
  it("leaves unrelated requests alone", () => {
    expect(missingDesignProposal("List projects.", "No projects.")).toBe(false);
  });
});

import { unrecordedDesignAnswer } from "../../src/agents/runtime/design-reply.js";
describe("recording design answers", () => {
  const history = [{role: "user", content: "It lives at /tmp/service. Before writing code, propose staffing and verification."}];
  it("requires a durable record after a design answer", () => {
    expect(unrecordedDesignAnswer("Choose Go and JSON storage.", history, [])).toBe(true);
    expect(unrecordedDesignAnswer("Choose Go and JSON storage.", history, ["create_project"])).toBe(false);
    expect(unrecordedDesignAnswer("List projects.", history, [])).toBe(false);
  });
});

import { completeDesignProposal } from "../../src/agents/runtime/design-reply.js";
it("retains a conditional staffing and verification proposal after an incomplete repair", () => {
  const request = "Before writing code, propose how the work is staffed and show how you will verify it.";
  const reply = '<kampaku-question>{"id":"stack"}</kampaku-question>';
  expect(completeDesignProposal(request, reply)).toContain("integration tests");
  expect(completeDesignProposal("List projects.", reply)).toBe(reply);
});
