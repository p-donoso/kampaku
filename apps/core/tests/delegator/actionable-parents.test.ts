import { describe, expect, it } from "vitest";
import { separateActionableParents } from "../../src/delegator/actionable-parents.js";

describe("actionable parents", () => {
  it("keeps implementation and its test executable in order", () => {
    const result = separateActionableParents([
      { title: "Phase 1", priority: 0 },
      { title: "Implement handler", priority: 1, parent_ref: "Phase 1" },
      { title: "Write handler test", priority: 2, parent_ref: "Implement handler" },
    ]);
    expect(result[2]?.parent_ref).toBe("Phase 1");
    expect(result[2]?.depends_on).toEqual(["Implement handler"]);
    expect(result[1]?.parent_ref).toBe("Phase 1");
  });
});
