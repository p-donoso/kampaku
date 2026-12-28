import { staticToolchains } from "@kampaku/toolchains";
import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** A package's declared name survives a directory move. Anonymous packages use their declaration bytes. */
export function packageCheckIdentity(directory: string): string | undefined {
  const markers = ["package.json", "pyproject.toml",
    ...staticToolchains.flatMap(profile => profile.manifests),
    "build.gradle", "build.gradle.kts", "Gemfile", "composer.json",
    "CMakeLists.txt", "build.zig", "Makefile", "justfile"];
  for (const marker of markers) {
    const path = join(directory, marker);
    try {
      const stat = lstatSync(path);
      if (!stat.isFile() || stat.size > 128_000) continue;
      const content = readFileSync(path, "utf8");
      let name: string | undefined;
      if (marker === "package.json" || marker === "composer.json") {
        const value: unknown = JSON.parse(content).name;
        if (typeof value === "string" && value.trim()) name = value.trim();
      } else if (marker === "go.mod") {
        name = /^module\s+(\S+)/m.exec(content)?.[1];
      } else if (marker === "Cargo.toml") {
        const section = /^\[package\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(content)?.[1];
        name = section && /^name\s*=\s*["']([^"']+)["']/m.exec(section)?.[1];
      } else if (marker === "pyproject.toml") {
        const section = /^\[(?:project|tool\.poetry)\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m.exec(content)?.[1];
        name = section && /^name\s*=\s*["']([^"']+)["']/m.exec(section)?.[1];
      }
      const identity = name ? marker + ":name:" + name : marker + ":content:" + content;
      return "pkg-" + createHash("sha256").update(identity).digest("hex").slice(0, 24);
    } catch { /* An unreadable or invalid declaration cannot identify a package. */ }
  }
  return undefined;
}
