import { describe, expect, it } from "vitest";
import { assertPublicSourceUrl } from "../src/tools/public-source.js";

describe("public source URL boundary", () => {
  it("accepts official HTTPS documentation and rejects local or redirected targets", () => {
    expect(assertPublicSourceUrl("https://www.jlpt.jp/e/about/index.html").hostname).toBe("www.jlpt.jp");
    expect(() => assertPublicSourceUrl("http://localhost:3001/keys")).toThrow();
    expect(() => assertPublicSourceUrl("https://jlpt.jp.evil.example/page")).toThrow();
    expect(() => assertPublicSourceUrl("https://user:pass@www.jlpt.jp/page")).toThrow();
  });

  it("accepts the package registry's metadata endpoint as a dependency fact source", () => {
    // Suite 22 `s22r3` could read direct and transitive dependencies from the lock and had no
    // reachable source for a package's latest version, license, module type, or engine floor.
    expect(assertPublicSourceUrl("https://registry.npmjs.org/chalk/latest").hostname).toBe("registry.npmjs.org");
    expect(assertPublicSourceUrl("https://registry.npmjs.org/dotenv/18.0.10").hostname).toBe("registry.npmjs.org");
  });
});
