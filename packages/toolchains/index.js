import catalog from "./catalog.json" with { type: "json" };

export const staticToolchains = catalog;

/** Match the exact command sequences declared in the shared catalog. */
export function catalogChecksIn(text) {
  const words = text.toLowerCase().split(/[\s`"'()]+/).filter(Boolean);
  const found = new Set();
  for (const profile of staticToolchains) {
    for (const check of profile.checks) {
      if (check.name === "install") continue;
      const command = [check.command, ...check.args].map(word => word.toLowerCase());
      if (words.some((_, index) => command.every((word, offset) => (words[index + offset] === word || words[index + offset]?.replace(/[.,;:]$/, "") === word)))) {
        found.add(check.name);
      }
    }
  }
  return [...found];
}
