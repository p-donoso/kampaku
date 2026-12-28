import { describe, expect, it } from "vitest";
import { createDb } from "../../src/persistence/db.js";
import {
  persistenceOwnership, PROJECT_FORMAT, PROJECT_SCHEMA_VERSION, validateProjectManifest,
} from "../../src/persistence/project-portability.js";

const manifest = {
  format: PROJECT_FORMAT,
  schemaVersion: PROJECT_SCHEMA_VERSION,
  projectId: "123e4567-e89b-42d3-a456-426614174000",
  snapshotId: "123e4567-e89b-42d3-a456-426614174001",
  createdAt: "2026-12-24T12:00:00.000Z",
};

describe("project portability contracts", () => {
  it("accounts for every persisted table", () => {
    const connection = createDb(":memory:");
    try {
      const tables = connection.sqlite.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name",
      ).all() as { name: string }[];
      expect(Object.keys(persistenceOwnership).sort()).toEqual(tables.map((table) => table.name));
    } finally {
      connection.close();
    }
  });

  it("accepts a versioned identity and rejects unknown versions and extra fields", () => {
    expect(validateProjectManifest(manifest)).toEqual({ ok: true, manifest });
    for (const schemaVersion of [1, 2]) {
      expect(validateProjectManifest({ ...manifest, schemaVersion })).toEqual({ ok: false, reason: "unsupported_version" });
    }
    expect(validateProjectManifest({ ...manifest, schemaVersion: 999 })).toEqual({ ok: false, reason: "unsupported_version" });
    expect(validateProjectManifest({ ...manifest, apiKey: "secret" })).toEqual({ ok: false, reason: "invalid_manifest" });
    for (const invalid of [null, [], { ...manifest, projectId: "../other" }, { ...manifest, createdAt: "invalid" }]) {
      expect(validateProjectManifest(invalid)).toEqual({ ok: false, reason: "invalid_manifest" });
    }
  });
});
