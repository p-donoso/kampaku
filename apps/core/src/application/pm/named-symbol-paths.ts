import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";

/**
 * Files a plan orders by naming a symbol rather than a path.
 *
 * Measured 2026-12-10 on eval suite 08's second run (`s08r27`). The plan's leaf said *"new methods in
 * existing `WordsTest` class"* and *"Only the two files named in the title change"*, while the title named
 * only `src/textstats/words.py`. The job wrote the test file the description ordered, its declared check
 * passed, and closure refused `tests/test_words.py` as `files_changed_out_of_scope`. The plan asked for a
 * file it never named in the tokenizer's vocabulary; a class name is a name a reader can resolve.
 *
 * The reader is deliberately narrow: only a class named in the text with the word `class` beside it
 * (`existing `WordsTest` class`, `class `WordsTest``), and only a file under a test or source directory
 * that declares `class <Name>`. A bounded walk keeps a large checkout from turning a closure decision into
 * a full-tree scan. A name it cannot find adds nothing; the scope is never widened by a guess.
 */

const SKIPPED_DIRECTORIES = new Set([
  ".git",
  ".github",
  "node_modules",
  "dist",
  "build",
  "target",
  "vendor",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  "coverage",
  ".turbo",
]);

const MAX_FILES = 400;
const MAX_BYTES = 256 * 1024;

function namedClasses(text: string): string[] {
  const names = new Set<string>();
  for (const match of text.matchAll(/`([A-Z][A-Za-z0-9_]*)`\s+class\b/g)) names.add(match[1]!);
  for (const match of text.matchAll(/\bclass\s+`([A-Z][A-Za-z0-9_]*)`/g)) names.add(match[1]!);
  for (const match of text.matchAll(/\bexisting\s+`([A-Z][A-Za-z0-9_]*)`/g)) names.add(match[1]!);
  return [...names];
}

function declaresClass(source: string, name: string): boolean {
  return new RegExp(`\\bclass\\s+${name}\\b`).test(source);
}

export function resolveNamedSymbolFiles(text: string, checkoutPath: string): string[] {
  const names = namedClasses(text);
  if (names.length === 0) return [];

  const matches: string[] = [];
  let visited = 0;

  const walk = (directory: string): void => {
    if (visited >= MAX_FILES) return;
    let entries: string[];
    try {
      entries = readdirSync(directory);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (visited >= MAX_FILES) return;
      if (SKIPPED_DIRECTORIES.has(entry)) continue;
      const absolute = join(directory, entry);
      let info;
      try {
        info = statSync(absolute);
      } catch {
        continue;
      }
      if (info.isDirectory()) {
        walk(absolute);
        continue;
      }
      if (!info.isFile() || info.size > MAX_BYTES) continue;
      visited += 1;
      let source: string;
      try {
        source = readFileSync(absolute, "utf8");
      } catch {
        continue;
      }
      if (names.some((name) => declaresClass(source, name))) {
        matches.push(relative(checkoutPath, absolute).split("\\").join("/"));
      }
    }
  };

  walk(checkoutPath);
  return [...new Set(matches)].sort();
}

/**
 * An absent test file a leaf names, resolved to the test file the checkout actually has.
 *
 * Measured 2026-12-11 on suite 19's `s19m40` (scenario M): the leaf said *"In the OrderBook test file
 * (`packages/orders/test/OrderBook.test.js` or create if missing) …"*, the checkout's test file is
 * `packages/orders/test/orders.test.js`, the job wrote the real file, and the closure refused it
 * `files_changed_out_of_scope` because the allowed set held only the invented path (BOARD F-260).
 *
 * Narrow on purpose: only a test-shaped path that does **not** exist is considered, and it resolves only
 * when its directory holds exactly one test file. A directory with two test files is an ambiguity the plan
 * has to state; the scope is never widened by a guess.
 */
function isTestFileName(name: string): boolean {
  return /\.(?:test|spec)\.[a-z0-9]+$/i.test(name) || /^(?:test_.*|.*_test)\.[a-z0-9]+$/i.test(name);
}

export function resolveAbsentTestFiles(paths: string[], checkoutPath: string): string[] {
  const found = new Set<string>();
  for (const raw of paths) {
    const path = raw.replace(/^\.\//, "");
    if (!isTestFileName(basename(path))) continue;
    if (existsSync(join(checkoutPath, path))) continue;
    const directory = dirname(path);
    if (directory === ".") continue;
    let entries: string[];
    try {
      entries = readdirSync(join(checkoutPath, directory));
    } catch {
      continue;
    }
    const tests = entries.filter((entry) => {
      if (!isTestFileName(entry)) return false;
      try {
        return statSync(join(checkoutPath, directory, entry)).isFile();
      } catch {
        return false;
      }
    });
    if (tests.length === 1) found.add(join(directory, tests[0]!).split("\\").join("/"));
  }
  return [...found];
}
