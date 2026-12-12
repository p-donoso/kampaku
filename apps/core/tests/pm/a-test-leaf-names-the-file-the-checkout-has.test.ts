import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { declaredScopePaths } from "../../src/application/pm/execute-work-item.js";
import type { WorkItemRecord } from "../../src/persistence/pm-store.js";

/**
 * **A test leaf names the test file the checkout has.**
 *
 * Suite 19's `s19m40` (scenario M), leaf `929f24c7`: *"Add test case for successful refund of paid order"*.
 * The plan's description said *"In the OrderBook test file (`packages/orders/test/OrderBook.test.js` or
 * create if missing) …"*, while the checkout's test file is `packages/orders/test/orders.test.js`. The job
 * wrote the real file, the check passed, and the closure refused it `files_changed_out_of_scope` because
 * the allowed set held only the invented path.
 *
 * The resolver is narrow: an absent test-shaped path is replaced by the **only** existing test file in
 * the same directory. A directory with two test files gets no guess — the plan has to say which one.
 */
function item(overrides: Partial<WorkItemRecord> = {}): WorkItemRecord {
  return {
    id: "leaf-1",
    projectId: "p1",
    title: "Add test case for successful refund of paid order",
    description:
      "In the OrderBook test file (packages/orders/test/OrderBook.test.js or create if missing), add a test " +
      "case that calls refund(orderId) and asserts status becomes refunded.",
    acceptanceCriteria: [
      "Test file contains a test named descriptively for successful refund",
      "Test passes when run with npm test --workspaces",
    ],
    frozenPaths: [],
    status: "in_progress",
    priority: 0,
    sortOrder: 0,
    dependsOn: [],
    createdAt: "",
    updatedAt: "",
    ...overrides,
  };
}

function checkout(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "kampaku-test-file-scope-"));
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path);
    mkdirSync(join(absolute, ".."), { recursive: true });
    writeFileSync(absolute, content);
  }
  return root;
}

describe("a test leaf names the test file the checkout has", () => {
  it("resolves an absent test file to the only existing test file beside it", () => {
    const checkoutPath = checkout({
      "packages/orders/test/orders.test.js": "import test from 'node:test';\n",
      "packages/orders/src/index.js": "export class OrderBook {}\n",
    });
    try {
      const paths = declaredScopePaths(item(), checkoutPath);
      expect(paths).toContain("packages/orders/test/OrderBook.test.js");
      expect(paths).toContain("packages/orders/test/orders.test.js");
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("does not guess when the directory holds more than one test file", () => {
    const checkoutPath = checkout({
      "packages/orders/test/orders.test.js": "import test from 'node:test';\n",
      "packages/orders/test/refund.test.js": "import test from 'node:test';\n",
    });
    try {
      const paths = declaredScopePaths(item(), checkoutPath);
      expect(paths).not.toContain("packages/orders/test/orders.test.js");
      expect(paths).not.toContain("packages/orders/test/refund.test.js");
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });

  it("keeps a test file the leaf already names correctly", () => {
    const checkoutPath = checkout({
      "packages/orders/test/orders.test.js": "import test from 'node:test';\n",
    });
    try {
      const workItem = item({
        description: "In packages/orders/test/orders.test.js add a refund test.",
      });
      const paths = declaredScopePaths(workItem, checkoutPath);
      expect(paths).toContain("packages/orders/test/orders.test.js");
    } finally {
      rmSync(checkoutPath, { recursive: true, force: true });
    }
  });
});
