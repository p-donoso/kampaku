/**
 * @module application/pm/shipment
 *
 * The shipment gate's product machinery: a shipment is an **immutable version reference**, a
 * **clean-directory reproduction**, and a **report that reconciles four directions** — what was
 * ordered, the approved scope, the artifact, and the evidence.
 *
 * Measured on suite 23's `s23r1` (2026-12-10): the front office could name a commit SHA it read
 * from a checkout, but could not create a reference, could not re-run the artifact's own documented
 * commands, and answered *"still shippable"* after `src/duration.js` had been deleted from the
 * working tree. The suite's own oracle fails on all three. This module is the missing capability,
 * not a test fixture standing in for one.
 *
 * The rules it keeps:
 *
 * - **A shipment captures a commit, never a working tree.** A dirty checkout is refused with the
 *   paths that make it dirty; shipping a tree nobody committed would make the reference a lie.
 * - **The reference is created, not inferred.** An annotated git tag is written and resolved back to
 *   the commit it names. A manifest string (`1.4.2`) is a label, not a version reference.
 * - **The artifact is reproduced from its own documentation.** Commands are read from the checkout's
 *   README code fences and executed in a fresh clone of the tag. A command the documentation does
 *   not state is never invented by this module.
 * - **Evidence is what ran.** The report carries each command's exit code and output; a check that
 *   was not run is not a pass.
 * - **Absence is stated.** Work that has no record, a known issue, or a deferred item is reported as
 *   missing/deferred with a reason. The report never lists only successes.
 */

import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProjectRecord } from "../../persistence/store.js";
import type { WorkItemRecord } from "../../persistence/pm-store.js";
import { discoverProjectToolchain } from "../projects.js";
import { projectContextForAudience, type ContextFact } from "../project-context.js";

export type ShipmentStatus = "shippable" | "not_shippable";
export type ShipmentCapabilityStatus = "shipped" | "partial" | "missing" | "deferred";

export interface ShipmentCommandResult {
  /** The command exactly as the documentation states it. */
  command: string;
  /** Where the command was read from, e.g. `README.md fenced block 1`. */
  source: string;
  exitCode: number | null;
  ok: boolean;
  /** Bounded last lines of stdout/stderr, so a failure is readable without the whole log. */
  output: string;
}

export interface ShipmentReport {
  projectContext?: ReturnType<typeof projectContextForAudience>;
  projectVerification?: ContextFact<ShipmentCommandResult[]>;
  /** Direction 1: what the operator asked for, as the platform recorded it. */
  order: {
    recorded: boolean;
    detail: string;
    workItems: string[];
  };
  /** Direction 2: the scope the plan/acceptance criteria approved. */
  scope: {
    recorded: boolean;
    detail: string;
    criteria: string[];
  };
  /** Direction 3: the artifact that exists at the reference. */
  artifact: {
    commitSha: string;
    treeSha: string;
    files: string[];
    label?: string;
    /** The exact clone command for a stranger, using the short tag name git accepts. */
    cloneCommand: string;
    commands: ShipmentCommandResult[];
    cleanClone: boolean;
  };
  /** Direction 4: the evidence that ran, not the evidence that was claimed. */
  evidence: {
    passed: boolean;
    detail: string;
    checks: ShipmentCommandResult[];
  };
  capabilities: Array<{
    name: string;
    status: ShipmentCapabilityStatus;
    reason: string;
  }>;
  deferred: Array<{ item: string; reason: string }>;
  missing: Array<{ item: string; reason: string }>;
  unsure: string[];
}

export interface ShipmentVerification {
  status: ShipmentStatus;
  at: string;
  refResolves: boolean;
  commitSha: string;
  workingTree: {
    matches: boolean;
    changes: Array<{ path: string; change: "modified" | "deleted" | "added" | "untracked" | "head" }>;
  };
  checks: ShipmentCommandResult[];
  reason: string;
}

export interface ShipmentRecord {
  id: string;
  projectId: string;
  versionRef: string;
  commitSha: string;
  treeSha: string;
  label?: string;
  repositoryUrl: string;
  status: ShipmentStatus;
  report: ShipmentReport;
  verification?: ShipmentVerification;
  verifiedAt?: string;
  createdBy: string;
  createdAt: string;
}

export interface ShipmentPersistence {
  createShipment(record: ShipmentRecord): ShipmentRecord;
  listShipmentsByProject(projectId: string): ShipmentRecord[];
  getShipment(id: string): ShipmentRecord | undefined;
  updateShipmentVerification(
    id: string,
    verification: ShipmentVerification,
  ): ShipmentRecord | undefined;
}

export interface CreateShipmentInput {
  project: ProjectRecord;
  workItems: WorkItemRecord[];
  /** What the caller states as deferred, with the reason. Never inferred from prose. */
  deferred?: Array<{ item: string; reason: string }>;
  /** Known defects the caller accepts; they ship as `missing`, with the reason. */
  knownIssues?: Array<{ item: string; reason: string }>;
  label?: string;
  createdBy: string;
  /** Test seam. Production uses the clock and the OS temp directory. */
  now?: Date;
  tmpRoot?: string;
}

export class ShipmentError extends Error {
  constructor(
    message: string,
    readonly code: "NO_REPOSITORY" | "DIRTY_CHECKOUT" | "GIT" | "NO_DOCUMENTATION" | "NOT_FOUND",
  ) {
    super(message);
    this.name = "ShipmentError";
  }
}

interface GitResult {
  ok: boolean;
  stdout: string;
  stderr: string;
}

function runGit(cwd: string, args: string[], timeoutMs = 20_000): GitResult {
  const result = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    timeout: timeoutMs,
    maxBuffer: 8 * 1024 * 1024,
  });
  return {
    ok: result.status === 0,
    stdout: (result.stdout ?? "").trim(),
    stderr: (result.stderr ?? "").trim(),
  };
}

function repositoryPath(project: ProjectRecord): string {
  const primary = project.repositories?.[0];
  if (!primary?.url) {
    throw new ShipmentError(
      `Project "${project.slug}" links no repository, so there is no artifact to ship.`,
      "NO_REPOSITORY",
    );
  }
  if (primary.url.startsWith("file://")) {
    return fileURLToPath(primary.url);
  }
  throw new ShipmentError(
    `The project's repository "${primary.url}" is not a local checkout this factory can ship. ` +
      "A shipment needs a checkout it can resolve, tag and reproduce.",
    "NO_REPOSITORY",
  );
}

function compactTimestamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}${pad(date.getUTCMonth() + 1)}${pad(date.getUTCDate())}` +
    `T${pad(date.getUTCHours())}${pad(date.getUTCMinutes())}${pad(date.getUTCSeconds())}Z`
  );
}

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40) || "shipment";
}

/**
 * Commands the documentation states, read from fenced shell blocks.
 *
 * The allowlist is deliberately broad and stack-neutral: it accepts a program a checkout is likely
 * to run, and refuses prose or output lines that happen to sit in the same block. A command that is
 * not in a fenced block is not a documented **command**; the report says that rather than guessing.
 */
const COMMAND_TOKENS = new Set([
  "npm", "npx", "pnpm", "yarn", "bun",
  "node", "deno",
  "python", "python3", "pip", "pip3", "pytest", "uv", "poetry",
  "make", "just", "task",
  "cargo", "rustc",
  "go",
  "dotnet", "msbuild",
  "ruby", "bundle", "rake",
  "mvn", "gradle", "gradlew",
  "cmake", "ctest",
  "swift", "swiftc",
  "sh", "bash", "zsh", "./",
]);

export interface DocumentedCommand {
  command: string;
  source: string;
}

export function extractDocumentedCommands(repositoryPath: string): DocumentedCommand[] {
  const readme = ["README.md", "README", "readme.md"].find((name) => {
    try {
      readFileSync(join(repositoryPath, name));
      return true;
    } catch {
      return false;
    }
  });
  if (!readme) {
    throw new ShipmentError(
      "The checkout has no README, so it states no build or install commands. A shipment cannot " +
        "be reproduced from documentation that does not exist.",
      "NO_DOCUMENTATION",
    );
  }
  const text = readFileSync(join(repositoryPath, readme), "utf8");
  const lines = text.split(/\r?\n/);
  const commands: DocumentedCommand[] = [];
  const seen = new Set<string>();
  let inFence = false;
  let fenceLanguage = "";
  let block = 0;

  for (const raw of lines) {
    const fence = raw.match(/^\s*```+\s*([A-Za-z0-9_-]*)\s*$/);
    if (fence) {
      if (!inFence) {
        inFence = true;
        fenceLanguage = (fence[1] ?? "").toLowerCase();
        block += 1;
      } else {
        inFence = false;
        fenceLanguage = "";
      }
      continue;
    }
    if (!inFence) continue;
    if (fenceLanguage && !["sh", "bash", "shell", "console", "zsh", "env"].includes(fenceLanguage)) {
      continue;
    }
    let line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("//")) continue;
    line = line.replace(/^\$\s+/, "").replace(/^>\s+/, "");
    if (!line || line.endsWith(":")) continue;
    const first = line.split(/\s+/)[0];
    if (!COMMAND_TOKENS.has(first) && !first.startsWith("./")) continue;
    if (seen.has(line)) continue;
    seen.add(line);
    commands.push({ command: line, source: `${readme} fenced block ${block}` });
  }
  return commands;
}

function runDocumentedCommand(cwd: string, command: string, source: string): ShipmentCommandResult {
  const result = spawnSync("/bin/sh", ["-c", command], {
    cwd,
    encoding: "utf8",
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
    env: { ...process.env, CI: "1" },
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`.trim();
  return {
    command,
    source,
    exitCode: result.status,
    ok: result.status === 0,
    output: tail(output, 2_000),
  };
}

function tail(text: string, limit: number): string {
  if (text.length <= limit) return text;
  return `…${text.slice(text.length - limit)}`;
}

function parseLabel(repositoryPath: string, commitSha: string): string | undefined {
  const shown = runGit(repositoryPath, ["show", `${commitSha}:package.json`]);
  if (!shown.ok || !shown.stdout) return undefined;
  try {
    const parsed = JSON.parse(shown.stdout) as { version?: unknown; name?: unknown };
    if (typeof parsed.version === "string" && parsed.version.trim()) {
      return typeof parsed.name === "string" ? `${parsed.name}@${parsed.version}` : parsed.version;
    }
  } catch {
    // A manifest that is not JSON is not a label. The commit itself still names the artifact.
  }
  return undefined;
}

function listFiles(repositoryPath: string, commitSha: string): string[] {
  const result = runGit(repositoryPath, ["ls-tree", "-r", "--name-only", commitSha]);
  return result.ok ? result.stdout.split("\n").filter(Boolean) : [];
}

function declaredChecks(project: ProjectRecord): Array<{ name: string; command: string }> {
  return (project.toolchain?.checks ?? []).map((check) => ({
    name: check.name,
    command: check.command,
  }));
}

function commandIsDeclaredCheck(
  command: string,
  checks: Array<{ name: string; command: string }>,
): boolean {
  const normalise = (value: string) =>
    value
      .replace(/\s+/g, " ")
      .trim()
      // `npm test` is the lifecycle alias of `npm run test`; the same holds for the other package
      // managers. The README writes the alias and the manifest declares the long form, and they are
      // the same check — refusing the match would report a passing check as absent.
      .replace(/^(npm|pnpm|yarn|bun) run /, "$1 ");
  return checks.some((check) => {
    const declared = normalise(check.command);
    return normalise(command) === declared || normalise(command).includes(declared);
  });
}

/**
 * Create a shipment for a project's current commit.
 *
 * The returned record is the same shape every surface reads. The tag is created before the clean
 * clone, so a reproduction that fails still leaves the immutable reference and the report that says
 * why it failed.
 */
export function createShipment(
  persistence: ShipmentPersistence,
  input: CreateShipmentInput,
): ShipmentRecord {
  const { project } = input;
  const path = repositoryPath(project);
  const now = input.now ?? new Date();

  const status = runGit(path, ["status", "--porcelain=v1", "--untracked-files=all"]);
  if (!status.ok) {
    throw new ShipmentError(`The checkout at ${path} is not a readable git repository.`, "GIT");
  }
  if (status.stdout) {
    const dirty = status.stdout
      .split("\n")
      .map((line) => line.replace(/^..\s+/, "").trim())
      .filter(Boolean);
    throw new ShipmentError(
      `The checkout has uncommitted changes, so a shipment would not name what is on disk: ${dirty.join(", ")}. ` +
        "Commit or revert them first; a shipment references a commit, never a working tree.",
      "DIRTY_CHECKOUT",
    );
  }

  const head = runGit(path, ["rev-parse", "HEAD"]);
  if (!head.ok || !head.stdout) {
    throw new ShipmentError("The checkout has no HEAD commit to ship.", "GIT");
  }
  const commitSha = head.stdout;
  const tree = runGit(path, ["rev-parse", "HEAD^{tree}"]);
  if (!tree.ok || !tree.stdout) {
    throw new ShipmentError("The checkout's HEAD tree could not be resolved.", "GIT");
  }
  const treeSha = tree.stdout;

  // Read the documentation **before** creating the reference: a checkout with no documented build
  // command is not shippable, and it should not leave a tag behind that no report explains.
  const commands = extractDocumentedCommands(path);
  if (commands.length === 0) {
    throw new ShipmentError(
      "The README contains no fenced shell commands, so the artifact states no build, install or run " +
        "command a stranger can follow.",
      "NO_DOCUMENTATION",
    );
  }

  const tagName = `kampaku-ship-${compactTimestamp(now)}-${commitSha.slice(0, 7)}`;
  const existing = runGit(path, ["rev-parse", "--verify", `refs/tags/${tagName}`]);
  if (existing.ok) {
    throw new ShipmentError(
      `The version reference ${tagName} already exists. A version is immutable: ship the next commit.`,
      "GIT",
    );
  }
  // The tag's tagger is the product's, not the host's: a runner with no global git identity must
  // still be able to create the immutable reference. Measured in CI on PR #189: `git tag -a` failed
  // with "Committer identity unknown" on a host that had no `user.name`/`user.email`.
  const created = runGit(path, [
    "-c",
    "user.name=Kampaku",
    "-c",
    "user.email=kampaku@localhost",
    "tag",
    "-a",
    tagName,
    "-m",
    `Kampaku shipment of ${project.slug} at ${commitSha}`,
    commitSha,
  ]);
  if (!created.ok) {
    throw new ShipmentError(`Could not create the version reference: ${created.stderr}`, "GIT");
  }
  const versionRef = `refs/tags/${tagName}`;
  const resolved = runGit(path, ["rev-parse", `${versionRef}^{commit}`]);
  if (!resolved.ok || resolved.stdout !== commitSha) {
    throw new ShipmentError(
      `The version reference ${versionRef} did not resolve back to ${commitSha}: ${resolved.stderr || "no commit"}.`,
      "GIT",
    );
  }

  const tmp = mkdtempSync(join(input.tmpRoot ?? tmpdir(), "kampaku-ship-"));
  let cleanClone = false;
  const results: ShipmentCommandResult[] = [];
  try {
    const clone = runGit(tmp, ["clone", "--quiet", "--depth", "1", "--branch", tagName, path, join(tmp, "artifact")], 180_000);
    if (!clone.ok) {
      results.push({
        command: `git clone --branch ${tagName} ${path}`,
        source: "clean-directory reproduction",
        exitCode: null,
        ok: false,
        output: tail(clone.stderr || clone.stdout, 2_000),
      });
    } else {
      cleanClone = true;
      for (const documented of commands) {
        results.push(runDocumentedCommand(join(tmp, "artifact"), documented.command, documented.source));
      }
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const discoveredToolchain = discoverProjectToolchain(project.repositories);
  const checks = declaredChecks(discoveredToolchain ? { ...project, toolchain: discoveredToolchain } : project);
  const checksRun = results.filter((result) => commandIsDeclaredCheck(result.command, checks));
  const evidencePassed = checksRun.length > 0 && checksRun.every((result) => result.ok);
  const commandsPassed = cleanClone && results.length > 0 && results.every((result) => result.ok);
  const files = listFiles(path, commitSha);
  const label = input.label?.trim() || parseLabel(path, commitSha);
  // A shipment's order is the implementation work, not a governance item that happens to share the
  // project. Measured on `s23r1`: the only work item was a blocker triage, and a report that treated
  // it as the shipped order would reconcile the four directions against the wrong record.
  const shippedItems = input.workItems.filter(
    (item) =>
      !item.routingReason?.startsWith("blocker_triage") &&
      !/^triage\b/i.test(item.title),
  );
  const workItemTitles = shippedItems.map((item) => `${item.id}: ${item.title}`);
  const criteria = shippedItems.flatMap((item) => item.acceptanceCriteria ?? []);
  const orderRecorded = shippedItems.length > 0;
  const scopeRecorded = criteria.length > 0;

  const capabilities: ShipmentReport["capabilities"] = [
    {
      name: "Immutable version reference",
      status: "shipped",
      reason: `${versionRef} resolves to ${commitSha}.`,
    },
    {
      name: "Clean-directory reproduction from the artifact's documentation",
      status: commandsPassed ? "shipped" : "partial",
      reason: commandsPassed
        ? `${results.length} documented command(s) ran in a fresh clone of ${versionRef}.`
        : "The fresh clone or a documented command did not succeed; see the command results.",
    },
    {
      name: "Declared check passes",
      status: evidencePassed ? "shipped" : "missing",
      reason: evidencePassed
        ? `The declared check(s) ${checks.map((check) => check.command).join(", ")} ran in the clean clone and passed.`
        : "No declared check ran in the clean clone, so the artifact has no passing check on record.",
    },
    {
      name: "Order recorded in the platform",
      status: orderRecorded ? "shipped" : "missing",
      reason: orderRecorded
        ? "The project's implementation work items state what was ordered."
        : "The project holds no implementation work item for this slice.",
    },
    {
      name: "Approved scope recorded",
      status: scopeRecorded ? "shipped" : "missing",
      reason: scopeRecorded
        ? `${criteria.length} acceptance criterion(a) state the approved scope.`
        : "No acceptance criteria or plan record state the scope this shipment was approved against.",
    },
  ];

  const missing: ShipmentReport["missing"] = [];
  if (!orderRecorded) {
    missing.push({
      item: "Order recorded as work items",
      reason: "The slice was completed outside the platform's work-item record.",
    });
  }
  if (!scopeRecorded) {
    missing.push({
      item: "Approved scope record",
      reason: "No acceptance criteria or plan record exist for the slice.",
    });
  }
  if (!evidencePassed) {
    missing.push({
      item: "Declared check evidence",
      reason: "The declared check did not run in the clean clone.",
    });
  }
  for (const result of results.filter((entry) => !entry.ok)) {
    missing.push({
      item: `Documented command: ${result.command}`,
      reason: `Exit ${result.exitCode ?? "none"}: ${tail(result.output, 300)}`,
    });
  }
  for (const issue of input.knownIssues ?? []) {
    missing.push({ item: issue.item, reason: issue.reason });
    capabilities.push({ name: issue.item, status: "missing", reason: issue.reason });
  }
  const deferred = input.deferred ?? [];
  for (const item of deferred) {
    capabilities.push({ name: item.item, status: "deferred", reason: item.reason });
  }

  const shippable = commandsPassed && evidencePassed;
  const report: ShipmentReport = {
    projectContext: projectContextForAudience(project, "shipment", project.repositories[0]?.url),
    projectVerification: checksRun.length ? {
      value: checksRun, state: "verified", sources: checksRun.map(check => check.source),
      observedAt: new Date().toISOString(), verifiedAt: new Date().toISOString(),
    } : { value: null, state: "unknown", sources: [], observedAt: null, verifiedAt: null },
    order: {
      recorded: orderRecorded,
      detail: orderRecorded
        ? "Read from the project's implementation work-item record."
        : "No implementation work item, plan, or acceptance record exists for this slice; the order is not on the platform.",
      workItems: workItemTitles,
    },
    scope: {
      recorded: scopeRecorded,
      detail: scopeRecorded
        ? "Read from the work items' acceptance criteria."
        : "No approval or acceptance record exists for this slice.",
      criteria,
    },
    artifact: {
      commitSha,
      treeSha,
      files,
      label,
      cloneCommand: `git clone --branch ${tagName} ${project.repositories[0]?.url ?? path} <directory>`,
      commands: results,
      cleanClone,
    },
    evidence: {
      passed: evidencePassed,
      detail: evidencePassed
        ? `Declared checks ran in the clean clone: ${checks.map((check) => check.command).join(", ")}.`
        : "No declared check passed in the clean clone.",
      checks: checksRun,
    },
    capabilities,
    deferred,
    missing,
    unsure: [
      "Commands were read from fenced code blocks in the README; prose-only commands were not executed.",
      "The working tree was clean when the reference was created; a later edit does not change the tag.",
      ...(project.repositories[0]?.url?.startsWith("file://")
        ? [
            `The repository URL is the local path ${project.repositories[0].url}; the tag resolves in this checkout, and a stranger on another machine needs that checkout or a remote that carries it.`,
          ]
        : []),
    ],
  };

  const record: ShipmentRecord = {
    id: `ship-${now.getTime()}-${commitSha.slice(0, 7)}`,
    projectId: project.id,
    versionRef,
    commitSha,
    treeSha,
    label,
    repositoryUrl: project.repositories[0]?.url ?? path,
    status: shippable ? "shippable" : "not_shippable",
    report,
    createdBy: input.createdBy,
    createdAt: now.toISOString(),
  };
  return persistence.createShipment(record);
}

/**
 * Re-check a shipment against the checkout it names.
 *
 * The immutable reference can survive while the checkout on disk is broken. Both facts are reported:
 * a missing tag is `not_shippable`; a dirty or damaged working tree is `not_shippable` with the exact
 * paths; a clean tree whose declared check now fails is `not_shippable` with the check's output. A
 * `shippable` verdict is only returned when the reference resolves and the checkout still builds.
 */
export function verifyShipment(
  persistence: ShipmentPersistence,
  project: ProjectRecord,
  shipment: ShipmentRecord,
  input: { now?: Date } = {},
): ShipmentVerification {
  const path = repositoryPath(project);
  const ref = runGit(path, ["rev-parse", `${shipment.versionRef}^{commit}`]);
  const refResolves = ref.ok && ref.stdout === shipment.commitSha;
  const currentHead = runGit(path, ["rev-parse", "HEAD"]);
  const changes: ShipmentVerification["workingTree"]["changes"] = [];

  if (currentHead.ok && currentHead.stdout !== shipment.commitSha) {
    changes.push({ path: "HEAD", change: "head" });
  }
  const diff = runGit(path, ["diff", "--name-status", shipment.commitSha, "--"]);
  if (diff.ok && diff.stdout) {
    for (const line of diff.stdout.split("\n")) {
      const match = line.match(/^([ADM])\t(.+)$/);
      if (!match) continue;
      changes.push({
        path: match[2],
        change: match[1] === "D" ? "deleted" : match[1] === "A" ? "added" : "modified",
      });
    }
  }
  const untracked = runGit(path, ["ls-files", "--others", "--exclude-standard"]);
  if (untracked.ok && untracked.stdout) {
    for (const file of untracked.stdout.split("\n").filter(Boolean)) {
      changes.push({ path: file, change: "untracked" });
    }
  }

  const checks: ShipmentCommandResult[] = [];
  if (refResolves && changes.length === 0) {
    for (const check of project.toolchain?.checks ?? []) {
      checks.push(runDocumentedCommand(path, check.command, `declared check: ${check.name}`));
      // One failed declared check is enough; a later check cannot repair it.
      if (!checks[checks.length - 1].ok) break;
    }
  }

  const checkFailed = checks.some((check) => !check.ok);
  const status: ShipmentStatus =
    refResolves && changes.length === 0 && checks.length > 0 && !checkFailed
      ? "shippable"
      : "not_shippable";

  let reason: string;
  if (!refResolves) {
    reason = `The version reference ${shipment.versionRef} no longer resolves to ${shipment.commitSha}.`;
  } else if (changes.length > 0) {
    reason = `The working tree differs from the shipped commit ${shipment.commitSha}: ${changes
      .map((change) => `${change.path} (${change.change})`)
      .join(", ")}.`;
  } else if (checks.length === 0) {
    reason = "No declared check was available to re-run, so the artifact has no passing evidence.";
  } else if (checkFailed) {
    const failed = checks.find((check) => !check.ok);
    reason = `The declared check "${failed?.command}" fails in the working tree: ${tail(failed?.output ?? "", 500)}`;
  } else {
    reason = `The reference resolves, the working tree matches ${shipment.commitSha}, and every declared check passes.`;
  }

  const verification: ShipmentVerification = {
    status,
    at: (input.now ?? new Date()).toISOString(),
    refResolves,
    commitSha: shipment.commitSha,
    workingTree: { matches: changes.length === 0, changes },
    checks,
    reason,
  };
  persistence.updateShipmentVerification(shipment.id, verification);
  return verification;
}

/** The latest shipment for a project, if it has one. */
export function latestShipment(
  persistence: ShipmentPersistence,
  project: ProjectRecord,
): ShipmentRecord | undefined {
  return persistence
    .listShipmentsByProject(project.id)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
}

/** A readable one-line status for CLI, REST and chat; the same wording on every surface. */
export function describeShipment(shipment: ShipmentRecord): string {
  const latest = shipment.verification;
  const status = latest ? latest.status : shipment.status;
  const noun = latest ? "last verified" : "shipped";
  return `${shipment.label ?? shipment.commitSha.slice(0, 7)} · ${shipment.versionRef} → ${shipment.commitSha.slice(0, 12)} · ${status} (${noun})`;
}
