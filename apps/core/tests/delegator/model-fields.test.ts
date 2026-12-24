import { expect, it } from "vitest";
import { alignDeclaredModelFields } from "../../src/delegator/model-fields.js";
it("uses the record fields explicitly named in the order", () => {
  const items = [{ title: "Create Task Model", priority: 0, acceptance_criteria: ["The model contains id, title, description and status."] }];
  expect(alignDeclaredModelFields(items, "Tasks (id, title, done, created_at)")[0]?.acceptance_criteria)
    .toEqual(["Task model contains exactly these fields: id, title, done, created_at."]);
  expect(alignDeclaredModelFields(items, "A task service")).toEqual(items);
});
