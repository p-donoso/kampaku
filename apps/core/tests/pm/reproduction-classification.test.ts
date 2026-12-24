import { expect, it } from "vitest";
import { readsAsMaintenanceRequest } from "../../src/application/pm/reproduction-evidence.js";

it("does not classify a new service's dependency constraint as maintenance", () => {
  expect(readsAsMaintenanceRequest("Build a service using the Go standard library only, with no external dependencies.")).toBe(false);
  expect(readsAsMaintenanceRequest("Update dependencies in the existing service.")).toBe(true);
});
