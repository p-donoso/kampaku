import { describe, expect, it } from "vitest";
import { requiresPeerReview } from "../../src/application/pm/done-honesty.js";

/**
 * **Reading a changelog is not release work (BOARD F-212).**
 *
 * Suite 21's `s21r12`. The chalk upgrade's research leaf is asked to *"list ONLY the changes that can affect this
 * CommonJS project … from the upstream release notes/changelog"*. `release` was in the sensitive-material vocabulary as a
 * bare word, the leaf matched, its job succeeded, and its closure was refused `peer_review_required` — a five-leaf
 * upgrade stopped on the leaf whose whole purpose was to read a document.
 *
 * What the vocabulary is for is the act of releasing. `release notes` is a document; `cut a release` is work.
 */
describe("the sensitive-material vocabulary", () => {
  const item = (title: string, description: string, acceptanceCriteria: string[] = []) =>
    ({ title, description, acceptanceCriteria }) as never;

  it("does not put a leaf that reads upstream release notes behind a peer review", () => {
    expect(
      requiresPeerReview(
        item(
          "Determine the latest published chalk version from the registry and list the changes that affect this checkout",
          "Read the upstream release notes/changelog published with the package and list only the breaking changes.",
          ["The completion report quotes the changelog entry for each breaking change it names."],
        ),
      ),
    ).toBe(false);
  });

  it("still requires one for a leaf that cuts or publishes a release", () => {
    for (const description of [
      "Cut a release for version 2.0.0 and publish the release.",
      "Own the release process and the sign-off checklist.",
      "Release the build to production after the checks pass.",
    ]) {
      expect(requiresPeerReview(item("Ship version 2.0.0", description)), description).toBe(true);
    }
  });

  it("keeps the rest of the vocabulary where it was", () => {
    expect(requiresPeerReview(item("Harden the parser", "Close the security hole in the parser."))).toBe(true);
    expect(requiresPeerReview(item("Document the architecture", "Write down how the modules fit."))).toBe(true);
    expect(requiresPeerReview(item("Add a type", "Tidy the formatter."))).toBe(false);
  });
});
