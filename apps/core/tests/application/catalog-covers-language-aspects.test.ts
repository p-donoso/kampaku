import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDb } from "../../src/persistence/db.js";
import { SkillStore, seedSkillsFromCatalog } from "../../src/persistence/skill-store.js";

/**
 * **The catalogue has a station for the languages a checkout actually has (BOARD F-223).**
 *
 * Measured 2026-11-05 on suite 18's `s18r2`: on a crate plus a Python package, every leaf was owned by the
 * project lead because the seed catalogue had no Rust or Python skill — the lead reported *"this catalog has no
 * Rust and no Python seed skill"* and offered to author them. The platform now ships the language stations, so a
 * lead can staff the work instead of owning every leaf of a non-Node checkout by default.
 */
describe("the skill catalogue covers language aspects", () => {
  let dataDir = "";

  afterEach(() => {
    if (dataDir) rmSync(dataDir, { recursive: true, force: true });
    dataDir = "";
  });

  it("ships Rust, Python and Go stations that a project lead can assign", () => {
    dataDir = mkdtempSync(join(tmpdir(), "kampaku-catalog-lang-"));
    const { db } = createDb(join(dataDir, "kampaku.db"));
    const skillStore = new SkillStore(db);
    const workspaceRoot = process.cwd().replace(/\/apps\/core$/, "");
    const seeded = seedSkillsFromCatalog(skillStore, workspaceRoot);
    expect(seeded).toBeGreaterThan(0);

    for (const [slug, display] of [
      ["rust-dev", "Rust Development"],
      ["python-dev", "Python Development"],
      ["go-dev", "Go Development"],
    ] as const) {
      const skill = skillStore.getSkill(slug);
      expect(skill, `${slug} is in the seed catalogue`).toBeTruthy();
      expect(skill?.name).toBe(display);
      expect(skill?.capabilities, "an executable seat, not a prompt-only station").toContain("code.agent");
      expect(skill?.promptFragment, "the station tells the seat how to read the checkout's checks").toMatch(
        /declared checks|repository's own|toolchain/i,
      );
    }
  });
});
