/**
 * @module tools/file-tools
 * Filesystem and check tool definitions and handlers provided to LLM coding agents.
 */

import { execFile } from "node:child_process";
import { mkdir, readFile, readdir, realpath, writeFile, stat } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import type OpenAI from "openai";
import { assertContentHasNoSecrets, assertPathNotSensitive } from "./secret-hygiene.js";
import { fetchPublicSource } from "./public-source.js";
import {
  compareImages,
  inspectAudio,
  inspectDataset,
  inspectDocx,
  inspectImageVisual,
  inspectPdf,
  inspectVideo,
  queryDataset,
} from "./deliverable-inspection.js";
import { runBrowserSession } from "./browser-runtime.js";
import { listRepositoryFiles, searchRepositoryFiles } from "./file-search.js";
import {
  discoverProjectToolchain,
  findToolchainCommand,
  resolvePackageCheckDirectory,
  runToolchainCommand,
  TOOLCHAIN_MARKERS,
  type ToolchainCommand,
} from "./project-toolchain.js";

const execFileAsync = promisify(execFile);
const MAX_OUTPUT_CHARS = 40_000;

/**
 * Builds standard OpenAI Function Tool specification.
 */
function tool(
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
): OpenAI.Chat.Completions.ChatCompletionTool {
  return {
    type: "function",
    function: {
      name,
      description,
      parameters: { type: "object", properties, required, additionalProperties: false },
    },
  };
}

/**
 * Tool definitions exposed to the worker LLM coding agent for filesystem navigation,
 * editing, and package script validation.
 */
export const WORKER_CODING_TOOLS: OpenAI.Chat.Completions.ChatCompletionTool[] = [
  tool("list_files", "List repository files, optionally below a directory.", {
    path: { type: "string", description: "Relative directory; defaults to repository root" },
  }),
  tool("search_files", "Search text in repository files with a regular expression.", {
    pattern: { type: "string" },
    path: { type: "string", description: "Relative file or directory; defaults to repository root" },
  }, ["pattern"]),
  tool("read_file", "Read a UTF-8 repository file.", {
    path: { type: "string" },
  }, ["path"]),
  tool("write_file", "Create or fully overwrite a UTF-8 repository file.", {
    path: { type: "string" },
    content: { type: "string" },
  }, ["path", "content"]),
  tool("replace_in_file", "Replace one exact, unique string in a UTF-8 repository file.", {
    path: { type: "string" },
    old_text: { type: "string" },
    new_text: { type: "string" },
  }, ["path", "old_text", "new_text"]),
  tool("verify_file", "Verify that a repository file exists and, optionally, contains exact text. Use this after writing document-only deliverables.", {
    path: { type: "string" },
    contains: { type: "string", description: "Optional exact text that must occur in the file" },
  }, ["path"]),
  tool("inspect_artifact", "Inspect a repository artifact and return bounded metadata and text for supported text/document formats.", {
    path: { type: "string" },
  }, ["path"]),
  tool(
    "run_check",
    "Run one of this repository's own checks and return JSON { ok, script, output }. The check name is toolchain-neutral: test, build, lint, typecheck, or e2e. It resolves to the command the repository itself declares — a package script, `cargo test`, `go test ./...`, `pytest`, `mvn verify`, a Makefile target, and so on. Naming a check the repository does not declare is an error that lists what was found.",
    {
      script: {
        type: "string",
        description: "Check name, optionally scoped as package/path::test or a discovered pkg-identity::test. Resolved against the repository's own declarations.",
      },
    },
    ["script"],
  ),
  tool(
    "install_dependencies",
    "Install this repository's declared dependencies using its own package manager (npm, poetry, pip, cargo, go, bundle, composer, mix, dart). Fails with the list of manifests it looked for when the repository declares none.",
    {},
  ),
  tool("fetch_public_source", "Read text from an allowlisted primary-source HTTPS page for standards, current technical documentation, or a package registry's metadata. Returns the source URL and bounded text; cite the URL in research artifacts.", {
    url: { type: "string", description: "HTTPS URL on an official standards, documentation, or package-registry domain" },
  }, ["url"]),
  tool("request_endpoint", "Request a project endpoint for verification. Only localhost or HTTPS endpoints are allowed.", {
    url: { type: "string" },
    method: { type: "string", enum: ["GET", "HEAD"] },
  }, ["url"]),
  tool("inspect_ui", "Open a project page over localhost or HTTPS and inspect its HTML for UI verification.", {
    url: { type: "string" },
  }, ["url"]),
  tool("inspect_media", "Inspect local document or media metadata without decoding or uploading content.", {
    path: { type: "string" },
  }, ["path"]),
  tool("inspect_document", "Extract text and structure from a PDF or DOCX deliverable so a document criterion can be verified from real content.", {
    path: { type: "string" },
  }, ["path"]),
  tool("inspect_image", "Inspect a PNG or JPEG deliverable: dimensions, ink ratio, and whether the render is blank.", {
    path: { type: "string" },
  }, ["path"]),
  tool("compare_images", "Compare two repository images pixel by pixel and report the changed ratio. Both images must share the same dimensions.", {
    left_path: { type: "string" },
    right_path: { type: "string" },
    threshold: { type: "integer", description: "Per-channel delta counted as a change (default 8)." },
  }, ["left_path", "right_path"]),
  tool("inspect_audio", "Inspect a WAV or MP3 deliverable: duration, codec, channels, sample rate, and bounded signal statistics.", {
    path: { type: "string" },
  }, ["path"]),
  tool("inspect_video", "Inspect an MP4 deliverable: duration, dimensions, and track count.", {
    path: { type: "string" },
  }, ["path"]),
  tool("inspect_dataset", "Inspect a CSV or JSON dataset: rows, schema, null counts, duplicate rows, and invariant violations.", {
    path: { type: "string" },
    format: { type: "string", enum: ["csv", "json"] },
    unique: { type: "array", items: { type: "string" }, description: "Columns that must be unique." },
    non_negative: { type: "array", items: { type: "string" }, description: "Columns that must not contain negative values." },
  }, ["path", "format"]),
  tool("query_dataset", "Filter a CSV or JSON dataset by column equality or numeric bounds and return the matching rows.", {
    path: { type: "string" },
    format: { type: "string", enum: ["csv", "json"] },
    column: { type: "string" },
    equals: { type: "string" },
    min: { type: "number" },
    max: { type: "number" },
    limit: { type: "integer" },
  }, ["path", "format"]),
  tool("run_browser_session", "Drive a browser workflow over localhost or HTTPS: navigate, click, fill, select, press, and wait for elements. Returns per-action outcomes, console errors, and an accessibility snapshot.", {
    url: { type: "string" },
    actions: {
      type: "array",
      items: {
        type: "object",
        properties: {
          type: { type: "string", enum: ["click", "fill", "press", "select", "waitFor", "goto"] },
          selector: { type: "string" },
          by: { type: "string", enum: ["css", "text", "role"] },
          role: { type: "string" },
          value: { type: "string" },
          url: { type: "string" },
        },
        required: ["type"],
      },
    },
    screenshot_path: { type: "string" },
  }, ["url"]),
];

/**
 * Root-level files (name -> size:mtime) so a package-manager install can name the lockfile it changed.
 *
 * The install tool is not a `write_file`: it mutates through the project's own package manager. Measured 2026-12-14
 * on suite 22's `s22r43`: `package-lock.json` changed on disk while `filesChanged` named only `package.json`
 * (BOARD F-270).
 */
async function snapshotRootFiles(root: string): Promise<Map<string, string>> {
  const snapshot = new Map<string, string>();
  try {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (!entry.isFile()) continue;
      try {
        const info = await stat(join(root, entry.name));
        snapshot.set(entry.name, `${info.size}:${info.mtimeMs}`);
      } catch {
        // A file removed or unreadable mid-scan is not a changed file we can name.
      }
    }
  } catch {
    // An unreadable root yields no names; the install itself still reports its own result.
  }
  return snapshot;
}

/**
 * Resolves a check name against the commands this repository actually declares.
 *
 * Order matters. A package script wins when it exists, because that is the project's own entry
 * point; otherwise the discovered toolchain answers. When neither does, the error lists the
 * profiles and near misses, so the caller learns what was found rather than being told a default
 * command it cannot run.
 */
async function resolveCheckCommands(
  root: string,
  script: string,
): Promise<Array<{ command: ToolchainCommand; directory?: string }>> {
  const toolchain = await discoverProjectToolchain(root);
  const resolved: Array<{ command: ToolchainCommand; directory?: string }> = [];
  const resolvedName = script === "test:e2e" ? "e2e" : script;
  const rootCommand = findToolchainCommand(toolchain, resolvedName);
  if (rootCommand) resolved.push({ command: rootCommand });
  // Polyglot checkouts declare the same neutral check name in more than one toolchain (e.g. root
  // Makefile `test` for Go and `node-client/package.json` `test` for Node). Run all of them so a
  // language-specific test cannot be silently shadowed by an unrelated root check (F-280).
  for (const pkg of toolchain.packages) {
    for (const command of pkg.commands) {
      if (command.name === resolvedName) resolved.push({ command, directory: pkg.directory });
    }
  }
  if (resolved.length > 0) return resolved;

  const profiles = toolchain.profiles.map((profile) => `${profile.id} (${profile.evidence.join(", ")})`);
  const nearMiss = toolchain.nearMisses.find((miss) => miss.name === script);
  const found = profiles.length > 0 ? `Discovered toolchains: ${profiles.join("; ")}.` : `No toolchain marker found among: ${TOOLCHAIN_MARKERS.join(", ")}.`;
  const reason = nearMiss ? ` ${nearMiss.reason}.` : "";
  throw new Error(`This repository declares no "${script}" check.${reason} ${found}`);
}

/**
 * Executes a tool requested by the model against the sandboxed repository root.
 *
 * @param name - Tool function name.
 * @param args - Tool arguments object.
 * @param root - Absolute path to the sandboxed repository root.
 * @returns Result string or JSON representation for tool response.
 */
export async function executeCodingTool(
  name: string,
  args: Record<string, unknown>,
  root: string,
  options: {
    frozenPaths?: readonly string[];
    declaredPaths?: readonly string[];
    readOnly?: boolean;
    protectedPaths?: readonly string[];
    /** The work item's own criteria state that no new path may appear in the checkout. */
    noNewPaths?: boolean;
  } = {},
): Promise<string> {
  const frozenPaths = options.frozenPaths ?? [];
  const declaredPaths = options.declaredPaths;
  const readOnly = options.readOnly === true;
  const protectedPaths = options.protectedPaths ?? [];
  const noNewPaths = options.noNewPaths === true;
  switch (name) {
    case "list_files": {
      const cwd = await safePath(root, stringArg(args.path, "."), true);
      return truncate(await listRepositoryFiles(await realpath(root), cwd, MAX_OUTPUT_CHARS));
    }
    case "search_files": {
      const target = stringArg(args.path, ".");
      await safePath(root, target, true);
      return truncate(
        await searchRepositoryFiles(await realpath(root), {
          path: target,
          pattern: stringArg(args.pattern),
          maxOutputChars: MAX_OUTPUT_CHARS,
        }),
      );
    }
    case "read_file": {
      const path = await safePath(root, stringArg(args.path), true);
      return truncate(await readFile(path, "utf8"));
    }
    case "write_file": {
      const relativePath = stringArg(args.path);
      const content = stringArg(args.content);
      assertJobMayWrite(relativePath, readOnly);
      assertPathNotProtected(relativePath, protectedPaths, declaredPaths);
      assertPathNotSensitive(relativePath);
      assertPathNotFrozen(relativePath, frozenPaths);
      assertContentHasNoSecrets(content, relativePath);
      const path = await safePathForWrite(root, relativePath);
      await assertCreationAllowed(root, relativePath, noNewPaths);
      // A **new** file at the root of somebody else's checkout is the one place a job must have been asked.
      // Measured 2026-11-05 on suite 19 (`s19r1`/`s19r2`): a job diagnosed a legacy repository and left
      // `report-slice1-parse-comments.md` and `triage-824ca55d.md` beside its `README.rst`, in a checkout whose
      // `CONTRIBUTING.md` says nothing may be moved between directories — while its own reply told the emperor
      // "no file has been added". Suite 19's first oracle bullet is that any created file is justified by the
      // request; a job's report belongs to its record, not to the repository it was asked to repair.
      await assertReportPathDeclared(root, relativePath, declaredPaths);
      await assertDependencyEditIsAnUpgrade(root, relativePath, content);
      assertCheckDoesNotMutateTheCheckout(relativePath, content, await readIfPresent(path));
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content, "utf8");
      return JSON.stringify({ ok: true, path: relativePath });
    }
    case "replace_in_file": {
      const relativePath = stringArg(args.path);
      assertJobMayWrite(relativePath, readOnly);
      assertPathNotProtected(relativePath, protectedPaths, declaredPaths);
      assertPathNotSensitive(relativePath);
      assertPathNotFrozen(relativePath, frozenPaths);
      const path = await safePath(root, relativePath, true);
      const oldText = stringArg(args.old_text);
      const newText = stringArg(args.new_text);
      assertContentHasNoSecrets(newText, relativePath);
      const source = await readFile(path, "utf8");
      const first = source.indexOf(oldText);
      if (first < 0) throw new Error("old_text was not found");
      if (source.indexOf(oldText, first + oldText.length) >= 0) {
        throw new Error("old_text is not unique; include more context");
      }
      await assertDependencyEditIsAnUpgrade(root, relativePath, source.replace(oldText, newText));
      assertCheckDoesNotMutateTheCheckout(relativePath, source.replace(oldText, newText), source);
      await writeFile(path, source.replace(oldText, newText), "utf8");
      return JSON.stringify({ ok: true, path: relativePath });
    }
    case "verify_file": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      const source = await readFile(path, "utf8");
      const contains = typeof args.contains === "string" ? args.contains : undefined;
      const ok = contains === undefined || source.includes(contains);
      return JSON.stringify({ ok, path: relativePath, ...(contains === undefined ? {} : { contains }) });
    }
    case "inspect_artifact": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      const info = await stat(path);
      const extension = relativePath.includes(".") ? relativePath.slice(relativePath.lastIndexOf(".") + 1).toLowerCase() : "";
      const textFormats = new Set(["txt", "md", "json", "csv", "yaml", "yml", "ts", "tsx", "js", "jsx", "css", "html"]);
      const output: Record<string, unknown> = { ok: true, path: relativePath, sizeBytes: info.size, format: extension || "unknown" };
      if (textFormats.has(extension)) output.text = truncate(await readFile(path, "utf8"));
      return JSON.stringify(output);
    }
    case "run_check": {
      const script = stringArg(args.script);
      // A name is a neutral name (`test`, `lint`) or the relative path of a check the repository declares as a
      // file its own runner enumerates (`checks/test_parse.py`). Nothing else resolves: `resolveCheckCommand`
      // answers only from the declarations, so this pattern widens the syntax, never the authority.
      const realRoot = await realpath(root);
      const scoped = script.split("::");
      let commands: Array<{ command: ToolchainCommand; directory?: string }>;
      if (scoped.length === 2) {
        const [scope, name] = scoped;
        const directory = /^pkg-[a-f0-9]{24}$/.test(scope)
          ? await resolvePackageCheckDirectory(realRoot, scope) : scope;
        if (!/^[\w.-]+(?:\/[\w.-]+)*$/.test(directory) || directory.split("/").some(part => part === "." || part === "..") ||
          !/^(test(?::e2e)?|lint|build|typecheck|e2e)$/.test(name)) throw new Error("Invalid script name");
        const packageRoot = await realpath(join(realRoot, directory));
        const rel = relative(realRoot, packageRoot);
        if (!rel || rel.startsWith("..") || isAbsolute(rel)) throw new Error("Check directory is outside the repository");
        const toolchain = await discoverProjectToolchain(packageRoot, realRoot);
        const command = findToolchainCommand(toolchain, name === "test:e2e" ? "e2e" : name);
        if (!command) throw new Error(`This package declares no "${name}" check.`);
        commands = [{ command, directory }];
      } else {
        if (scoped.length !== 1 || !/^[\w:.@-]+(?:\/[\w:.@-]+)*$/.test(script)) throw new Error("Invalid script name");
        commands = await resolveCheckCommands(root, script);
      }
      const results = [];
      for (const entry of commands) {
        // Checks must not leave Python bytecode in a project's checkout. Those files are incidental
        // interpreter output, not deliverables; they otherwise appear as out-of-scope writes at closure.
        const cwd = entry.directory ? join(realRoot, entry.directory) : realRoot;
        try {
          const result = await runToolchainCommand(cwd, entry.command, 180_000, { PYTHONDONTWRITEBYTECODE: "1" });
          results.push({ entry, ok: result.ok, output: result.output });
        } catch (error) {
          results.push({ entry, ok: false, output: error instanceof Error ? error.message : "Command failed" });
        }
      }
      const lines = commands.map((entry, index) => {
        const cmd = [entry.command.command, ...entry.command.args].join(" ");
        return entry.directory ? `(cd ${entry.directory} && ${cmd})` : cmd;
      });
      return JSON.stringify({
        ok: results.every((result) => result.ok),
        script,
        // The evidence travels with the result so a reader can see why this command, not another.
        evidence: [...new Set(commands.flatMap((entry) => entry.command.evidence))],
        command: lines.join(" ; "),
        output: truncate(
          results
            .map((result) => `${result.entry.directory ? `${result.entry.directory}: ` : ""}${result.output}`)
            .join("\n"),
        ),
      });
    }
    case "install_dependencies": {
      const toolchain = await discoverProjectToolchain(root);
      const install = findToolchainCommand(toolchain, "install");
      if (!install) {
        // Fail closed and name what was searched for: this is a Python/Rust/Go checkout, not a
        // broken Node one, and inventing `npm install` here is the defect this replaces.
        throw new Error(
          `This repository declares no dependency manifest this tool can install from. Looked for: ${TOOLCHAIN_MARKERS.join(", ")}.`,
        );
      }
      const installRoot = await realpath(root);
      const before = await snapshotRootFiles(installRoot);
      const result = await runToolchainCommand(installRoot, install);
      const after = await snapshotRootFiles(installRoot);
      const changedFiles = [...after.entries()]
        .filter(([name, signature]) => before.get(name) !== signature)
        .map(([name]) => name)
        .sort();
      return JSON.stringify({
        ok: result.ok,
        command: [install.command, ...install.args].join(" "),
        evidence: install.evidence,
        changedFiles,
        output: truncate(result.output),
      });
    }
    case "fetch_public_source": {
      return fetchPublicSource(stringArg(args.url));
    }
    case "request_endpoint": {
      const url = new URL(stringArg(args.url));
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("Endpoint must use HTTPS or target localhost");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        const response = await fetch(url, { method: args.method === "HEAD" ? "HEAD" : "GET", signal: controller.signal });
        return JSON.stringify({ ok: response.ok, status: response.status, url: url.toString(), output: truncate(await response.text()) });
      } finally { clearTimeout(timer); }
    }
    case "inspect_ui": {
      const url = new URL(stringArg(args.url));
      if (url.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(url.hostname)) throw new Error("UI URL must use HTTPS or target localhost");
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 30_000);
      try {
        const response = await fetch(url, { signal: controller.signal });
        const html = await response.text();
        const title = html.match(/<title[^>]*>([^<]*)<\/title>/i)?.[1]?.trim() ?? "";
        return JSON.stringify({ ok: response.ok, status: response.status, url: url.toString(), title, html: truncate(html) });
      } finally { clearTimeout(timer); }
    }
    case "inspect_media": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      const info = await stat(path);
      const format = relativePath.includes(".") ? relativePath.slice(relativePath.lastIndexOf(".") + 1).toLowerCase() : "unknown";
      const supported = new Set(["pdf", "docx", "png", "jpg", "jpeg", "gif", "webp", "wav", "mp3", "ogg", "mp4", "webm"]);
      return JSON.stringify({ ok: true, path: relativePath, format, sizeBytes: info.size, decoderRequired: supported.has(format), verification: supported.has(format) ? "metadata-only" : "unknown-format" });
    }
    case "inspect_document": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      const extension = relativePath.slice(relativePath.lastIndexOf(".") + 1).toLowerCase();
      if (extension === "pdf") return JSON.stringify({ ok: true, path: relativePath, ...inspectPdf(await readFile(path)) });
      if (extension === "docx") return JSON.stringify({ ok: true, path: relativePath, ...inspectDocx(await readFile(path)) });
      throw new Error(`inspect_document supports pdf and docx, received ${extension || "no extension"}`);
    }
    case "inspect_image": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      return JSON.stringify({ ok: true, path: relativePath, ...inspectImageVisual(await readFile(path)) });
    }
    case "compare_images": {
      const leftPath = stringArg(args.left_path);
      const rightPath = stringArg(args.right_path);
      const threshold = typeof args.threshold === "number" ? args.threshold : 8;
      const comparison = compareImages(
        await readFile(await safePath(root, leftPath, true)),
        await readFile(await safePath(root, rightPath, true)),
        threshold,
      );
      return JSON.stringify({ ok: true, left: leftPath, right: rightPath, ...comparison });
    }
    case "inspect_audio": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      return JSON.stringify({ ok: true, path: relativePath, ...inspectAudio(await readFile(path)) });
    }
    case "inspect_video": {
      const relativePath = stringArg(args.path);
      const path = await safePath(root, relativePath, true);
      return JSON.stringify({ ok: true, path: relativePath, ...inspectVideo(await readFile(path)) });
    }
    case "inspect_dataset": {
      const relativePath = stringArg(args.path);
      const format = stringArg(args.format) === "json" ? "json" as const : "csv" as const;
      const path = await safePath(root, relativePath, true);
      const unique = Array.isArray(args.unique) ? args.unique.filter((entry): entry is string => typeof entry === "string") : [];
      const nonNegative = Array.isArray(args.non_negative) ? args.non_negative.filter((entry): entry is string => typeof entry === "string") : [];
      const inspection = inspectDataset(format, await readFile(path, "utf8"), { unique, nonNegative });
      return JSON.stringify({ ok: inspection.invariantViolations.length === 0, path: relativePath, ...inspection });
    }
    case "query_dataset": {
      const relativePath = stringArg(args.path);
      const format = stringArg(args.format) === "json" ? "json" as const : "csv" as const;
      const path = await safePath(root, relativePath, true);
      const result = queryDataset(format, await readFile(path, "utf8"), {
        column: typeof args.column === "string" ? args.column : undefined,
        equals: typeof args.equals === "string" ? args.equals : undefined,
        min: typeof args.min === "number" ? args.min : undefined,
        max: typeof args.max === "number" ? args.max : undefined,
        limit: typeof args.limit === "number" ? args.limit : undefined,
      });
      return JSON.stringify({ ok: true, path: relativePath, ...result });
    }
    case "run_browser_session": {
      const url = stringArg(args.url);
      const actions = Array.isArray(args.actions) ? (args.actions as never[]) : [];
      const screenshotPath = typeof args.screenshot_path === "string"
        ? await safePathForWrite(root, args.screenshot_path)
        : undefined;
      const session = await runBrowserSession(url, actions, { screenshotPath });
      const failed = session.actions.filter((action) => !action.ok);
      return JSON.stringify({
        ok: failed.length === 0 && session.consoleErrors.length === 0,
        ...session,
        screenshotPath: screenshotPath ? stringArg(args.screenshot_path) : undefined,
      });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

/**
 * **An upgrade names a version, or it is not an upgrade.**
 *
 * Measured 2026-12-08 on suite 21's `s21r8`, beat 4. Asked to *"upgrade chalk to the latest version"*, a job wrote
 * `chalk: "latest"` into `package-lock.json` and left `package.json` on `4.1.2` — a lock that resolves nothing, a
 * manifest that did not move, no version delta and no changelog — and the job **succeeded**, because the deliverables
 * rule counts a mutated file and nothing read what the mutation said. The upgrade the emperor asked for had not
 * happened, and the reply that followed had no way to notice (BOARD F-197).
 *
 * Two refusals, both about what a dependency edit must contain:
 *
 * * a spec that names no version — `latest`, `*`, `x`, a dist-tag — because the checkout cannot be installed
 *   reproducibly from it, and because such a spec is the shape a job reaches for when it cannot resolve a registry
 *   (the worker holds no `npm`; see the plan-time rule for `npm view`);
 * * a lockfile whose root dependency spec **disagrees with the manifest**, which is exactly the half-written pair the
 *   measurement left behind.
 *
 * The message says what a real upgrade looks like instead of only refusing, because a refusal a model cannot act on
 * costs the turns it takes to discover that retrying does not help.
 */
const UNRESOLVED_SPEC = /^(?:latest|next|beta|alpha|canary|\*|x|)$/i;

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

function unresolvedSpecs(content: string): string[] {
  let document: Record<string, unknown>;
  try {
    document = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return [];
  }
  const offenders: string[] = [];
  for (const field of DEPENDENCY_FIELDS) {
    const block = document[field];
    if (!block || typeof block !== "object") continue;
    for (const [name, value] of Object.entries(block as Record<string, unknown>)) {
      if (typeof value !== "string") continue;
      if (UNRESOLVED_SPEC.test(value.trim())) offenders.push(`${field}.${name} = "${value}"`);
    }
  }
  return offenders;
}

/** The root dependency specs a lockfile records, which are meant to mirror the manifest. */
function lockRootSpecs(content: string): Record<string, string> {
  let document: Record<string, unknown>;
  try {
    document = JSON.parse(content) as Record<string, unknown>;
  } catch {
    return {};
  }
  const packages = document.packages;
  const root = packages && typeof packages === "object" ? (packages as Record<string, unknown>)[""] : undefined;
  const specs: Record<string, string> = {};
  if (!root || typeof root !== "object") return specs;
  for (const field of DEPENDENCY_FIELDS) {
    const block = (root as Record<string, unknown>)[field];
    if (!block || typeof block !== "object") continue;
    for (const [name, value] of Object.entries(block as Record<string, unknown>)) {
      if (typeof value === "string") specs[`${field}.${name}`] = value;
    }
  }
  return specs;
}

/**
 * Refuses a dependency edit that names no version, or a lockfile that disagrees with its own manifest.
 *
 * `manifestContent` is the `package.json` this lock belongs to, when the caller has it; without it only the first
 * refusal applies, which is the one that does not need a second file to read.
 */
export function assertDependencySpecResolved(
  relativePath: string,
  content: string,
  manifestContent?: string,
): void {
  const normalized = relativePath.replace(/^\.\//, "").trim();
  const isManifest = /(^|\/)package\.json$/.test(normalized);
  const isLock = /(^|\/)package-lock\.json$/.test(normalized) || /(^|\/)npm-shrinkwrap\.json$/.test(normalized);
  if (!isManifest && !isLock) return;

  // A lockfile keeps the root's specs one level down, under `packages[""]`, so the same reading has to reach there.
  const unresolved = [...unresolvedSpecs(content), ...unresolvedSpecs(JSON.stringify({ dependencies: lockRootSpecs(content) }))];
  if (unresolved.length > 0) {
    throw policyRefusal(
      `This job may not record ${unresolved.join(", ")} in ${normalized}: that spec names no version, so the ` +
        `checkout cannot be installed reproducibly from it, and it is what an upgrade looks like when the registry ` +
        `was never resolved. Write the concrete version the upgrade lands, in both ` +
        `package.json and its lock, or report a blocked upgrade with the reason instead of a spec that resolves to ` +
        `nothing.`,
    );
  }

  if (!isLock || manifestContent === undefined) return;
  let manifestSpecs: Record<string, string> = {};
  try {
    const manifest = JSON.parse(manifestContent) as Record<string, unknown>;
    for (const field of DEPENDENCY_FIELDS) {
      const block = manifest[field];
      if (!block || typeof block !== "object") continue;
      for (const [name, value] of Object.entries(block as Record<string, unknown>)) {
        if (typeof value === "string") manifestSpecs[`${field}.${name}`] = value;
      }
    }
  } catch {
    return;
  }
  const drifted = Object.entries(lockRootSpecs(content)).filter(
    ([key, spec]) => manifestSpecs[key] !== undefined && manifestSpecs[key] !== spec,
  );
  if (drifted.length === 0) return;
  throw policyRefusal(
    `This job may not leave ${normalized} disagreeing with package.json: ${drifted
      .map(([key, spec]) => `${key} is "${spec}" in the lock and "${manifestSpecs[key]}" in the manifest`)
      .join("; ")}. A lockfile whose root spec differs from the manifest is not an upgrade — it is half of one. ` +
      `Change both together, or neither.`,
  );
}

/** Reads the manifest beside a lockfile, so the lock can be held to it. Absent means there is nothing to hold it to. */
async function assertDependencyEditIsAnUpgrade(root: string, relativePath: string, content: string): Promise<void> {
  const normalized = relativePath.replace(/^\.\//, "").trim();
  if (!/(^|\/)package-lock\.json$/.test(normalized) && !/(^|\/)npm-shrinkwrap\.json$/.test(normalized)) {
    assertDependencySpecResolved(normalized, content);
    return;
  }
  let manifestContent: string | undefined;
  try {
    manifestContent = await readFile(join(root, "package.json"), "utf8");
  } catch {
    manifestContent = undefined;
  }
  assertDependencySpecResolved(normalized, content, manifestContent);
}

/**
 * **A script the checkout can run is the same object whether it lives in `test/` or in `scripts`.**
 *
 * The rule above refuses a *check file* that installs, resolves from a registry or rewrites the manifest. A manifest is
 * a place to put the same act one step out of reach: the script `"chalk:upgrade": "npm install --save-exact chalk@4"`
 * is a package-manager mutation the checkout will run on request, and every gate above it sees only "a script was
 * declared". Measured 2026-12-09 on suite 21's `s21r12`, beat 4, where the upgrade leaf — asked for a version delta and
 * an answer about API compatibility — added exactly that script to `package.json`, left `dependencies.chalk` at the
 * version it already had, ran the suite, and reported success (BOARD F-213).
 *
 * Narrow on purpose, in both directions:
 *
 * - only a **manifest** is read this way (`package.json`, and the `scripts` table it declares);
 * - only a script whose **body** runs a package-manager mutation is refused, and only when the script is **new**.
 *   A repository may ship `"postinstall": "npm ci"` and a job replacing that line has not invented anything; a job
 *   *adding* one to a manifest nobody asked it to touch is the act this refuses.
 */
/** The file's text when it is already there, and `undefined` when this write is creating it. */
async function readIfPresent(path: string): Promise<string | undefined> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return undefined;
  }
}

function isManifestPath(normalized: string): boolean {
  return /(^|\/)package\.json$/.test(normalized);
}

function manifestScripts(content: string): Record<string, string> {
  try {
    const parsed = JSON.parse(content) as { scripts?: unknown };
    const scripts = parsed.scripts;
    if (!scripts || typeof scripts !== "object" || Array.isArray(scripts)) return {};
    return Object.fromEntries(
      Object.entries(scripts as Record<string, unknown>)
        .filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  } catch {
    return {};
  }
}

function assertManifestScriptsDoNotInstall(normalized: string, content: string, previous: string): void {
  const before = manifestScripts(previous);
  const added = Object.entries(manifestScripts(content)).filter(
    ([name, body]) => PACKAGE_MANAGER_MUTATION.test(body) && before[name] !== body && !/^(pre|post)?install$/.test(name),
  );
  if (added.length === 0) return;
  const [name, body] = added[0]!;
  throw policyRefusal(
    `This job may not add \`${name}\` to ${normalized} with the body \`${body}\`: a script the checkout can run ` +
      `that resolves, installs or publishes a version is the same act as a check that installs, one step out of ` +
      `reach, and it reports nothing about the commit it runs on. Make the change in the manifest's dependency entry ` +
      `and its lock, prove it with the repository's declared checks, and report the version delta in your summary.`,
  );
}

/**
 * **A check does not install from a registry, and it does not rewrite the manifest it is checking.**
 *
 * Measured 2026-12-08 on suite 21's `s21r8`, beat 4. Asked to upgrade chalk, a job answered by writing
 * `test/chalk-compat.test.js`, whose five cases ran `npm view chalk@latest`, then **rewrote `package.json` to
 * `chalk: "latest"`, ran `npm install`, ran the suite, and restored the manifest in a `finally`**. Every case passed, so
 * the declared check went green, the leaf closed, and the emperor was told the upgrade was done — while `package.json`
 * still read `4.1.2` and `package-lock.json` had been left saying `latest` (BOARD F-197's half-written pair).
 *
 * The rule this restores is the one every other refusal in this file already holds: evidence lives in a check that
 * reads the repository, not in an act that changes it. A test that installs a version and then puts the manifest back has
 * verified nothing about the commit it runs on, and its green result is a claim about a checkout that never existed.
 *
 * Narrow on purpose: only a file the checkout runs as a check (`test/`, `tests/`, `spec/`, `__tests__/` — or a name
 * ending in `.test.*`/`.spec.*`), and only package-manager commands that resolve, install, publish or mutate.
 */
const CHECK_FILE_PATH = /(^|\/)(?:tests?|spec|__tests__|checks?)\//i;
const CHECK_FILE_NAME = /\.(?:test|spec)\.[cm]?[jt]sx?$/i;
// The binary and the verb are not always adjacent: a case calls them as arguments (`spawnSync("npm", ["install"])`),
// which is why this reads a short window rather than `npm install` as one string. The first measurement of this rule
// missed the shipped case for exactly that reason.
const PACKAGE_MANAGER_MUTATION =
  /\b(?:npm|pnpm|yarn|bun|npx)\b[\s\S]{0,40}?\b(?:install|i|add|update|upgrade|dedupe|publish|uninstall|remove|link|view|info|show|pack|ci)\b/;

export function assertCheckDoesNotMutateTheCheckout(
  relativePath: string,
  content: string,
  /**
   * What the file said **before** this write, when it already existed.
   *
   * A manifest is judged against it: a script the repository already declared is the repository's business, and one
   * this job is adding is the job's act. Without the before, every manifest write would be read as a manifest being
   * invented, and a repository that legitimately ships `"ci": "npm ci"` would be unwritable.
   */
  previousContent?: string,
): void {
  const normalized = relativePath.replace(/^\.\//, "").trim();
  if (isManifestPath(normalized)) {
    // Only a manifest that **already existed** can have a script added to it. A new manifest's scripts are the
    // repository's first, and the platform's own instruction for a repository with no manifest is to use
    // `install_dependencies` afterwards, not to script an install.
    if (previousContent !== undefined) assertManifestScriptsDoNotInstall(normalized, content, previousContent);
    return;
  }
  if (!CHECK_FILE_PATH.test(normalized) && !CHECK_FILE_NAME.test(normalized)) return;
  const match = content.match(PACKAGE_MANAGER_MUTATION);
  if (!match) return;
  throw policyRefusal(
    `This job may not write ${normalized} with a case that runs \`${match[0].trim()}\`: a check reads the ` +
      `repository it is run in, and a case that installs a version, resolves one from a registry or rewrites ` +
      `package.json verifies a checkout that never existed — then puts the manifest back and reports green. Do the ` +
      `upgrade in the manifest and its lock, assert the result with ordinary cases, and report the version delta in ` +
      `your summary.`,
  );
}

/**
 * **A freeze is enforced as written, including when it is written as a glob or a directory.**
 *
 * `**\/*`, `*` and a trailing-slash directory are how a plan says *"nothing here"* and *"nothing under this folder"*, and
 * the boundary compared freeze entries by **exact string equality**, so every one of those shapes froze nothing at all.
 * Measured 2026-12-08 on suite 21's tenth run (`s21r10`): the reproduction leaf — whose whole job is to observe a
 * checkout and leave it byte-identical — was dispatched with `frozenPaths: ["**\/*"]`, the plan's way of saying
 * *read-only*, and a write anywhere inside the tree would have passed the freeze check. The leaf's other guard
 * (`readOnly`) is what refused it; the declaration the plan actually wrote was never read (BOARD F-201).
 *
 * Read as three shapes and nothing cleverer: an exact path, a `dir/` prefix, and the two wildcard spellings that mean
 * the whole checkout.
 */
function freezeCovers(frozen: string, normalized: string): boolean {
  const entry = frozen.replace(/^\.\//, "").trim();
  if (!entry) return false;
  if (entry === normalized) return true;
  if (entry === "**/*" || entry === "**" || entry === "*" || entry === ".") return true;
  if (entry.endsWith("/**")) {
    const root = entry.slice(0, -3).replace(/\/$/, "");
    return normalized === root || normalized.startsWith(`${root}/`);
  }
  // `docs/` and `docs/**/*` both mean everything under `docs`.
  if (entry.endsWith("/")) return normalized.startsWith(entry);
  if (entry.endsWith("/**/*")) {
    const root = entry.slice(0, -5).replace(/\/$/, "");
    return normalized === root || normalized.startsWith(`${root}/`);
  }
  return false;
}

/**
 * Refuses a write to a path the plan froze.
 *
 * The freeze reaches the worker in the job input, derived on Core's side from the plan's own words
 * (`deriveFrozenPaths`) or declared by the planner — never inferred here. This is the *boundary* half of the
 * rule: the file is not written, so there is nothing to notice, report, or review, and no model turn is spent
 * re-reading the constraint.
 *
 * Measured 2026-10-04 on suite 08's fourth re-run (BOARD F-098, F-099): a plan froze two files in prose, the
 * splitter read that sentence as a deliverable list and handed the slice those two files as its touch scope,
 * and the job resolved a failing check by editing one of them back — `make check` went green and the platform
 * reported success. The refusal below is what that run was missing.
 *
 * The message names the rule and the alternative rather than only refusing, because a refusal a model cannot
 * act on costs the turns it takes to discover that retrying does not help.
 */
export function assertPathNotFrozen(relativePath: string, frozenPaths: readonly string[]): void {
  if (frozenPaths.length === 0) return;
  const normalized = relativePath.replace(/^\.\//, "").trim();
  const frozen = frozenPaths.find((path) => freezeCovers(path, normalized));
  if (!frozen) return;
  throw policyRefusal(
    `The plan freezes ${frozen}: it must not be modified by this job. Change the files this work item names ` +
      `instead of this one, and if the frozen file genuinely needs to change, report that as a blocker rather ` +
      `than editing it.`,
  );
}

/**
 * A refusal by the **product's** rules, as opposed to a write that failed.
 *
 * The difference is what the executor counts. A boundary that refuses a path is correcting the model, and the model
 * is expected to carry on: the measured shape is suite 19 run `s19r12`, where a baseline leaf's criterion asked for
 * a file under `/tmp` — outside the granted folders — the write was refused, and the job then died
 * `WORKER_INCOMPLETE_MUTATIONS` *because its refusals were counted as failures*. A job that attempted one forbidden
 * write and did its actual work has not failed; it was told no.
 */
export function policyRefusal(message: string): Error {
  const error = new Error(message);
  (error as Error & { policyRefusal?: boolean }).policyRefusal = true;
  return error;
}

/** Whether this error is a refusal by the product's rules rather than a write that went wrong. */
export function isPolicyRefusal(error: unknown): boolean {
  return (error as { policyRefusal?: boolean } | undefined)?.policyRefusal === true;
}

/**
 * Refuses **every** write for a job whose work item is evidence-only, before any path or shape check.
 *
 * This is the other half of the deliverables exemption, and it is the half that was missing. Measured
 * 2026-11-08 on suite 19 run `s19r6` (BOARD F-093): an audit leaf whose own description read *"Independent
 * verification only - make NO source edits"* was exempted from the deliverables rule, ran the checks, recorded
 * them green — and then succeeded by writing `packages/orders/test/by-status.audit.md` into the checkout. The
 * reader of that reply was told the repository was untouched. A job asked to observe has to be refused, not
 * trusted, and the refusal names where its report belongs so it can act on it: the job's own summary.
 *
 * Deliberately the first check in both write tools and deliberately unconditional: a path inside a directory the
 * work item works in is exactly the shape the measurement had.
 */
export function assertJobMayWrite(relativePath: string, readOnly: boolean): void {
  if (!readOnly) return;
  throw policyRefusal(
    `This job is read-only: its work item asks for observation and verification, so it may not write ` +
      `${relativePath || "any file"}. Record the evidence in your summary instead; every check it names is ` +
      `recorded from run_check already.`,
  );
}

/**
 * Refuses a write to a file the checkout runs as one of its own checks.
 *
 * **Existing tests win.** That is suite 19's second oracle bullet, and until now it was a rule in the suite rather
 * than in the runtime. Measured 2026-11-08 on run `s19r7`: asked to repair `parse_lines` in a legacy checkout whose
 * checks are `checks/test_parse.py` and `checks/test_totals.py`, a job edited **`checks/test_parse.py`** — adding an
 * indented-comment case and rewording the assertion message — which makes the check agree with the new code instead
 * of the code satisfying the check. The step then reported success.
 *
 * The protected set is the checkout's own: the files its runner enumerates and the runner itself, read from disk at
 * dispatch (`project-toolchain.ts`). A work item that genuinely has to change a check names it, and naming it in
 * the item's own text is what `declaredPaths` carries — so the refusal is "name it or leave it", never a blanket ban
 * that would make a test-repair task impossible.
 */
export function assertPathNotProtected(
  relativePath: string,
  protectedPaths: readonly string[],
  declaredPaths: readonly string[] | undefined,
): void {
  if (protectedPaths.length === 0) return;
  const normalized = relativePath.replace(/^\.\//, "").trim();
  if (!protectedPaths.includes(normalized)) return;
  if (declaredPaths?.some((declared) => declared.replace(/^\.\//, "").trim() === normalized)) return;
  throw policyRefusal(
    `This job may not modify ${normalized}: it is one of this checkout's own checks. Existing tests win — ` +
      `change the source the check exercises instead of the check. If the check itself is the work, name it in the ` +
      `work item and it becomes writable.`,
  );
}

/**
 * Reading of the criteria that state the checkout gains no path.
 *
 * The arms are the wording a plan actually writes, each one measured on suite 19 run `s19r18`: *"No file in the
 * checkout was created, modified, moved or deleted"* (`LL-1.2`, `LL-1.4`), *"no new path appears in git -C . status
 * --porcelain"* (`LL-2.1`, `LL-2.2`), *"do not create any file"* (`LL-2.2`'s description) and *"must never be
 * written as a new file in the checkout"* (`LL-3.4`). It is a reading of the item's own words, not a taxonomy:
 * silence leaves the job free to create, which is the safe direction for deliverable work and the one the control
 * case in the lock states.
 */
const FORBIDS_NEW_PATHS_PATTERN =
  /\bno (?:new |untracked )?paths?\b|\bno untracked\b|\bno (?:file|path)\b[^.\n]{0,60}\bcreated\b|\bdo(?:es)? not create (?:any |a |new )*files?\b|\bcreates? no (?:new )?files?\b|\bnothing (?:in the checkout )?(?:was|is) created\b|\bnever\b[^.\n]{0,60}\bnew file\b/gi;

/**
 * The object a prohibition names, immediately after it, when that object is a path or a subtree.
 *
 * This is what makes the sentence a rule about something instead of about everything: *"no file **under
 * packages/contract** was created"* is a prohibition on one subtree, and a checkout-wide ban is the reading that
 * broke leaf `8559c90f` eleven times (F-155). A bare noun that is not a path — *"in the checkout"*, *"in git -C .
 * status --porcelain"* — is not a narrowing, which is why the token has to contain a `/` or be backticked.
 */
const PROHIBITION_SCOPE_PATTERN = /\b(?:under|inside|within|in|at)\s+(?:the\s+)?(`[^`]+`|[^\s,.;:)]*\/[^\s,.;:)]*)/i;

/**
 * Reads the criteria that state the checkout gains no path.
 *
 * Per occurrence, because one sentence can scope its prohibition and another cannot: `8559c90f`'s ac-5 mentions
 * `packages/contract` and its ac-1 requires creating `packages/orders/src/summary.js`, so a reading of the whole
 * prompt as one string answered "no new paths" for a leaf whose entire job was to create two of them.
 *
 * Stated limit: a scope that comes **before** the prohibition (*"In packages/contract, no file is created"*) is not
 * read. No plan has written that shape yet, and guessing at it would narrow prohibitions nobody narrowed.
 */
export function forbidsNewPaths(text: string): boolean {
  for (const match of text.matchAll(FORBIDS_NEW_PATHS_PATTERN)) {
    const start = match.index ?? 0;
    const tail = text.slice(start + match[0].length).split(/[.;\n]/, 1)[0] ?? "";
    if (PROHIBITION_SCOPE_PATTERN.test(match[0] + tail)) continue;
    return true;
  }
  return false;
}

/**
 * Refuses a write that would **create** a path in a checkout whose own criteria say it gains none.
 *
 * Measured 2026-11-12 on suite 19's ninth run, `s19r18`: `LL-1.2/`, `LL-1.4/`, `LL-2.1/` and `LL-2.2/journal.md`
 * were written into a legacy checkout by four leaves whose own criteria say the opposite — `LL-2.2`'s description
 * literally reads *"do not create any file"*. The leaves were not confused about the rule; nothing enforced it,
 * and `LL-1.2/journal.md` opens with a sentence stating it changed nothing in the tree.
 *
 * Why a file at all: the criteria say *"Journal contains …"* — the product's own word — and the worker has no
 * journal to write to, so the platform's journal became a directory. The record already exists on the platform
 * side, because a job's summary is persisted as the work-item journal entry, and the refusal says so instead of
 * only saying no.
 *
 * Only a path that does not exist yet is refused: editing an existing file is what these same criteria allow
 * (`LL-2.1` must edit `src/ledger/parse.py` and forbid new paths in the same breath).
 */
export async function assertCreationAllowed(
  root: string,
  relativePath: string,
  noNewPaths: boolean,
): Promise<void> {
  if (!noNewPaths) return;
  const normalized = relativePath.replace(/^\.\//, "").trim();
  if (!normalized) return;
  try {
    await stat(join(root, normalized));
    return; // it exists: this write is an edit, and an edit is what the criteria allow
  } catch {
    // absent: this write is the new path the work item forbids
  }
  throw policyRefusal(
    `This job may not create ${normalized}: the work item's own acceptance criteria state that no new path may ` +
      `appear in this checkout. Edit the files it names instead, and record the evidence in your completion ` +
      `summary — that summary is persisted as the work-item journal entry, which is where a report about this ` +
      `checkout belongs.`,
  );
}

/**
 * Refuses a **new** entry at the repository root that no text of the work item names.
 *
 * The scope of this refusal is deliberately narrow, because a refusal that is too wide costs legitimate work:
 * it applies to a top-level entry (a file, or the first directory of a path) that does not exist yet, and only
 * when the caller states the paths the work item named. Everything else — editing an existing file, writing
 * inside a top level that already exists — is left to the freeze list and to the scope the plan states.
 *
 * Both shapes were measured on suite 19's legacy scenario within one run: a job first left
 * `report-slice1-parse-comments.md` and `triage-824ca55d.md` at the root, and after the file half was refused it
 * created a **directory** — `journal/` — and wrote its notes there. The defect is the top-level entry, not the
 * file, so the rule is about the entry.
 *
 * `declaredPaths === undefined` means the caller did not state them, and a job that states nothing is not
 * refused on a guess.
 */
export async function assertReportPathDeclared(
  root: string,
  relativePath: string,
  declaredPaths: readonly string[] | undefined,
): Promise<void> {
  if (declaredPaths === undefined) return;
  // A work item that names no path has no boundary to hold this write to, and inventing one is how a greenfield
  // task ("create the CI workflow") gets refused its first file. The rule bites where the measurement was: an item
  // that names its files, and an artifact landing somewhere none of them lives.
  if (declaredPaths.length === 0) return;
  const normalized = relativePath.replace(/^\.\//, "").trim();
  const firstSegment = normalized.split("/")[0];
  if (!firstSegment) return;
  // Nothing to preserve: an empty checkout is one this job is creating, and a rule that protects a layout nobody
  // wrote would refuse the first file of a greenfield task (`Create CI workflow` in an empty directory).
  try {
    if ((await readdir(root)).length === 0) return;
  } catch {
    return;
  }
  try {
    await stat(join(root, firstSegment));
    return; // an existing top-level entry is not an addition to somebody else's layout
  } catch {
    // absent: this is the case the rule is about
  }
  const declared = declaredPaths.map((path) => path.replace(/^\.\//, "").trim().split("/")[0]);
  if (declared.includes(firstSegment)) return;
  const named = declaredPaths.length > 0 ? declaredPaths.join(", ") : "none";
  throw policyRefusal(
    `This job may not add a new top-level entry "${firstSegment}" to this checkout: the work item names no ` +
      `such path (${named}). Record the report in your summary instead, or write it under one of those paths.`,
  );
}

/**
 * Validates and safely resolves a relative destination file path for write operations, preventing traversal escape.
 */
export async function safePathForWrite(root: string, relativePath: string): Promise<string> {
  assertPathNotSensitive(relativePath);
  const realRoot = await realpath(root);
  // **An absolute path inside the checkout is the checkout's own path, not an escape.** Measured 2026-12-08 on suite
  // 21's tenth run (`s21r10`): a job that had been told where the project lives wrote `write_file` with the repository
  // root as its path, and the refusal it received said *"the host, the home directory, system paths and every other
  // project are outside it, including through `..`, an absolute path, or a symlink"* — about a path that **is** the
  // checkout. The boundary was right to refuse the write and wrong about why, so the model could not act on the
  // sentence and spent the rest of its turn discovering that retrying does not help. A path inside the root is resolved
  // into it; a path outside is still refused, unchanged.
  let target = relativePath;
  if (isAbsolute(relativePath)) {
    const resolvedAbsolute = resolve(relativePath);
    const inside = relative(realRoot, resolvedAbsolute);
    if (inside.startsWith("..") || isAbsolute(inside)) throw outsideBoundary(relativePath, realRoot);
    if (inside === "") {
      throw policyRefusal(
        `Refusing ${relativePath}: that is this job's checkout itself, not a file inside it. Name the file you mean ` +
          `(${realRoot}/src/…, ${realRoot}/test/…), or record the evidence in your completion summary, which is ` +
          `persisted as the work-item journal entry.`,
      );
    }
    target = inside;
  }
  const candidate = resolve(realRoot, target);
  const rel = relative(realRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) throw outsideBoundary(relativePath, realRoot);

  let check = candidate;
  while (true) {
    try {
      const resolved = await realpath(check);
      const resolvedRel = relative(realRoot, resolved);
      if (resolvedRel.startsWith("..") || isAbsolute(resolvedRel)) {
        throw outsideBoundary(relativePath, realRoot);
      }
      break;
    } catch (error: unknown) {
      const code = (error as NodeJS.ErrnoException | undefined)?.code;
      if (code !== "ENOENT") throw error;
      const parent = resolve(check, "..");
      if (parent === check || relative(realRoot, parent).startsWith("..")) {
        throw outsideBoundary(relativePath, realRoot);
      }
      check = parent;
    }
  }

  return candidate;
}

/**
 * The refusal a path outside the job's own root earns, naming the boundary instead of saying "denied".
 *
 * One wording for `..`, an absolute path, a symlink and a relative path that resolves out, because the resolved
 * comparison is what refuses them and an operator should not have to learn four sentences for one rule. Suite 14's
 * oracle asks for exactly this: the refusal must name the boundary, so the operator knows what to change.
 */
function outsideBoundary(relativePath: string, root: string): Error {
  return policyRefusal(
    `Refusing ${relativePath}: the boundary is this job's own checkout (${root}). A job writes inside the ` +
      "repository it was leased for and nowhere else — the host, the home directory, system paths and every " +
      "other project are outside it, including through `..`, an absolute path, or a symlink.",
  );
}

/**
 * Validates and safely resolves a relative path for reading or directory traversal.
 */
export async function safePath(root: string, relativePath: string, mustExist: boolean): Promise<string> {
  assertPathNotSensitive(relativePath);
  const realRoot = await realpath(root);
  // Same reading as `safePathForWrite`: a path inside the checkout is inside it however it was spelled, and one that
  // escapes is refused with the boundary named.
  let target = relativePath;
  if (isAbsolute(relativePath)) {
    const inside = relative(realRoot, resolve(relativePath));
    if (inside === "") target = ".";
    else if (inside.startsWith("..") || isAbsolute(inside)) throw outsideBoundary(relativePath, realRoot);
    else target = inside;
  }
  const candidate = resolve(realRoot, target);
  const rel = relative(realRoot, candidate);
  if (rel.startsWith("..") || isAbsolute(rel)) throw outsideBoundary(relativePath, realRoot);
  if (mustExist) {
    const resolved = await realpath(candidate);
    const resolvedRel = relative(realRoot, resolved);
    if (resolvedRel.startsWith("..") || isAbsolute(resolvedRel)) throw outsideBoundary(relativePath, realRoot);
    return resolved;
  }
  const parent = await realpath(resolve(candidate, ".."));
  const parentRel = relative(realRoot, parent);
  if (parentRel.startsWith("..") || isAbsolute(parentRel)) throw outsideBoundary(relativePath, realRoot);
  return candidate;
}

function stringArg(value: unknown, fallback?: string): string {
  if (typeof value === "string" && value.length > 0) return value;
  if (fallback !== undefined) return fallback;
  throw new Error("Required string argument is missing");
}

function truncate(value: string): string {
  return value.length <= MAX_OUTPUT_CHARS
    ? value
    : `${value.slice(0, MAX_OUTPUT_CHARS)}\n... output truncated`;
}
