import { describe, expect, it } from "vitest";
import { markupText } from "../src/tools/markup-text.js";

describe("markup text extraction", () => {
  it("omits script and style contents with case-insensitive closing tags", () => {
    expect(markupText('<p title="a>b">Hello</p><SCRIPT>bad()</script ><style>x</style>World', {
      separator: " ", omitScripts: true,
    }).replace(/\s+/g, " ").trim()).toBe("Hello World");
  });

  it("preserves text and removes namespaced XML tags", () => {
    expect(markupText("<w:p><w:t>one &amp; two</w:t></w:p>\n")).toBe("one &amp; two\n");
  });
});
