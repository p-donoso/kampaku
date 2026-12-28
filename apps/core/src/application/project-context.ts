import { staticToolchains } from "@kampaku/toolchains";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProjectRecord, RepositoryReference, Store } from "../persistence/store.js";
import { CHECK_SCRIPT_NAMES, resolveDeclaredCheckCommands } from "./pm/declared-checks.js";
import { packageCheckIdentity } from "./pm/package-check-identity.js";

export type ContextState = "declared" | "discovered" | "verified" | "stale" | "unknown";
export interface ContextFact<T> {
  value: T | null;
  state: ContextState;
  sources: string[];
  observedAt: string | null;
  verifiedAt: string | null;
  previousState?: "discovered" | "verified";
}

export const DECLARATION_FIELDS = [
  "objective", "workOrder", "projectType", "architecture", "scope", "nonGoals", "constraints",
  "approvals", "resources", "deployment", "services", "compatibility", "testStrategy",
  "coverageGaps", "acceptanceEvidence", "shipmentDefinition", "risks", "blockers", "decisions",
] as const;
export type DeclarationField = typeof DECLARATION_FIELDS[number];
export type ContextDeclarations = Partial<Record<DeclarationField, string[]>>;
export interface ContextCheck { name: string; command: string; directory: string; evidence: string; runnerEvidence?: string; packageIdentity?: string }
export interface ContextRepository {
  id: string;
  url: string;
  role: ContextFact<string>;
  branch: ContextFact<string>;
  defaultBranch: ContextFact<string>;
  localPath: ContextFact<string>;
  access: ContextFact<string>;
  revision: ContextFact<string>;
  documentation: ContextFact<string>;
  languages: ContextFact<string[]>;
  toolchains: ContextFact<string[]>;
  checks: ContextFact<ContextCheck[]>;
  fingerprint: string | null;
}
export interface ProjectContext {
  version: 1;
  packageCheckIdentityVersion?: 1;
  projectId: string;
  fields: Record<DeclarationField, ContextFact<string[]>> & {
    name: ContextFact<string>;
    slug: ContextFact<string>;
    purpose: ContextFact<string>;
    lifecycle: ContextFact<string>;
    owner: ContextFact<string>;
  };
  repositories: ContextRepository[];
  refreshedAt: string;
}

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const SKIP = new Set([".git", ".kampaku", ".next", ".venv", "venv", "node_modules", "vendor", "target", "dist", "build", "__pycache__", ".cache"]);
const MANIFESTS: Record<string, string> = {
  "package.json": "Node.js", "pyproject.toml": "Python", "requirements.txt": "Python",
  "setup.py": "Python", "setup.cfg": "Python", "pytest.ini": "Python", "tox.ini": "Python",
  "build.gradle": "Gradle",
  "build.gradle.kts": "Gradle", "Gemfile": "Ruby", "composer.json": "PHP",
  "CMakeLists.txt": "CMake", "build.zig": "Zig",
  ...Object.fromEntries(staticToolchains.flatMap(profile => profile.manifests.map(manifest => [manifest, profile.language]))),
};
const MARKERS = new Set([...Object.keys(MANIFESTS), ...CHECK_SCRIPT_NAMES.filter(name => !name.includes("/")), "tsconfig.json", "Makefile", "justfile",
  "pnpm-lock.yaml", "yarn.lock", "package-lock.json", "pnpm-workspace.yaml", "go.work", "Cargo.lock"]);
const EXTENSIONS: Record<string, string> = { ts: "TypeScript", tsx: "TypeScript", js: "JavaScript", jsx: "JavaScript",
  py: "Python", rs: "Rust", go: "Go", java: "Java", rb: "Ruby", php: "PHP", dart: "Dart", ex: "Elixir", exs: "Elixir", zig: "Zig", c: "C", cpp: "C++" };

function unknown<T>(): ContextFact<T> {
  return { value: null, state: "unknown", sources: [], observedAt: null, verifiedAt: null };
}
function fact<T>(value: T | null | undefined, state: "declared" | "discovered" | "verified", sources: string[], at: string): ContextFact<T> {
  if (value === null || value === undefined || value === "" || (Array.isArray(value) && value.length === 0)) return unknown<T>();
  return { value, state, sources, observedAt: at, verifiedAt: state === "verified" ? at : null };
}
function sorted(values: Set<string>): string[] { return [...values].sort(); }
function repositoryId(url: string): string { return createHash("sha256").update(url).digest("hex").slice(0, 24); }

interface Inspection {
  fingerprint: string | null;
  access: string;
  revision?: string;
  branch?: string;
  documentation?: string;
  languages: string[];
  toolchains: string[];
  checks: ContextCheck[];
  evidence: string[];
  languageEvidence: string[];
  toolchainEvidence: string[];
  packageDirectories: string[];
  workspace: boolean;
  complete: boolean;
  localPath?: string;
  projectType?: string;
  projectTypeEvidence?: string;
}

function declaredNodeManager(root: string, directory: string): { name: string; evidence: string } | undefined {
  let current = directory;
  for (;;) {
    const manifest = join(root, current, "package.json");
    try {
      if (existsSync(manifest)) {
        const manager = JSON.parse(readFileSync(manifest, "utf8")).packageManager as unknown;
        const match = typeof manager === "string" ? /^(npm|pnpm|yarn)@/.exec(manager) : null;
        if (match) return { name: match[1], evidence: join(current, "package.json") + " packageManager" };
      }
    } catch { /* An invalid manifest declares no manager. */ }
    for (const [lock, name] of [["package-lock.json", "npm"], ["pnpm-lock.yaml", "pnpm"], ["yarn.lock", "yarn"]]) {
      if (existsSync(join(root, current, lock))) return { name, evidence: join(current, lock) };
    }
    if (current === ".") return undefined;
    const parent = relative(".", join(current, "..")) || ".";
    if (parent === current || parent.startsWith("..")) return undefined;
    current = parent;
  }
}

function inspectRepository(repo: RepositoryReference): Inspection {
  const empty: Inspection = { fingerprint: null, access: "unverified", languages: [], toolchains: [], checks: [],
    evidence: [], languageEvidence: [], toolchainEvidence: [], packageDirectories: [], workspace: false, complete: false };
  if (!repo.url.startsWith("file://")) return empty;
  let root: string;
  try {
    root = fileURLToPath(repo.url);
    if (!statSync(root).isDirectory()) return { ...empty, access: "unavailable" };
    root = realpathSync(root);
    readdirSync(root);
  } catch { return { ...empty, access: "unavailable" }; }

  const hash = createHash("sha256");
  const languages = new Set<string>();
  const toolchains = new Set<string>();
  const evidence: string[] = [];
  const languageEvidence: string[] = [];
  const toolchainEvidence: string[] = [];
  const directories = new Set<string>();
  const packages = new Set<string>();
  let workspace = false;
  let projectType: string | undefined;
  let projectTypeEvidence: string | undefined;
  let complete = true;
  let visited = 0;
  const scan = (directory: string, depth: number) => {
    if (++visited > 150) { complete = false; return; }
    let entries;
    try { entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); }
    catch { complete = false; return; }
    const rel = relative(root, directory) || ".";
    for (const entry of entries) {
      const name = entry.name;
      if (entry.isDirectory()) {
        if (SKIP.has(name) || name.startsWith(".")) continue;
        if (depth < 3) scan(join(directory, name), depth + 1);
        else complete = false;
      } else if (entry.isFile()) {
        const path = rel === "." ? name : `${rel}/${name}`;
        const language = name.includes(".") ? EXTENSIONS[name.split(".").pop() ?? ""] : undefined;
        if (language) { languages.add(language); languageEvidence.push(path); evidence.push(path); hash.update(path); }
        if (!MARKERS.has(name)) continue;
        if (name === "Makefile" || name === "justfile" || CHECK_SCRIPT_NAMES.includes(name)) directories.add(rel);
        evidence.push(path);
        hash.update(path);
        try {
          const full = join(directory, name);
          if (statSync(full).size > 128_000) { complete = false; continue; }
          const content = readFileSync(full);
          hash.update(content);
          hash.update(String(statSync(full).mode & 0o111));
          if (MANIFESTS[name]) { toolchains.add(MANIFESTS[name]); toolchainEvidence.push(path); packages.add(rel); directories.add(rel); }
          if (name === "tsconfig.json") { languages.add("TypeScript"); languageEvidence.push(path); }
          if (name === "pnpm-workspace.yaml" || name === "go.work") workspace = true;
          if (name === "package.json") {
            try {
              const manifest = JSON.parse(content.toString()) as { workspaces?: unknown; bin?: unknown; exports?: unknown; main?: unknown };
              if (manifest.workspaces) workspace = true;
              if (rel === "." && manifest.bin && !manifest.exports && !manifest.main) {
                projectType = "tooling";
                projectTypeEvidence = path + " bin";
              }
            } catch { complete = false; }
          }
          if (name === "Cargo.toml" && /\[workspace\]/.test(content.toString())) workspace = true;
        } catch { complete = false; }
      }
    }
  };
  scan(root, 0);
  const git = (...args: string[]) => {
    try { return execFileSync("git", ["-C", root, ...args], { encoding: "utf8", timeout: 1500,
      stdio: ["ignore", "pipe", "ignore"], env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" } }).trim() || undefined; }
    catch { return undefined; }
  };
  const top = git("rev-parse", "--show-toplevel");
  const atRoot = top === root;
  const revision = atRoot ? git("rev-parse", "--verify", "HEAD") : undefined;
  const branch = atRoot ? git("symbolic-ref", "--quiet", "--short", "HEAD") : undefined;
  hash.update(revision ?? "");
  hash.update(branch ?? "");
  const documentation = existsSync(join(root, "docs")) && statSync(join(root, "docs")).isDirectory() ? "docs/" : undefined;
  hash.update(documentation ?? "");
  const checks: ContextCheck[] = [];
  for (const directory of new Set([".", ...directories])) {
    const packageIdentity = directory === "." ? undefined : packageCheckIdentity(join(root, directory));
    for (const check of resolveDeclaredCheckCommands(join(root, directory), root)) {
      if (/^(?:npm|pnpm|yarn) run /.test(check.command)) {
        const manager = declaredNodeManager(root, directory);
        if (!manager) continue;
        checks.push({ ...check, command: `${manager.name} run ${check.command.split(" run ")[1]}`, directory, runnerEvidence: manager.evidence, packageIdentity });
      } else {
        checks.push({ ...check, directory, packageIdentity });
      }
    }
  }
  return { fingerprint: hash.digest("hex"), access: "readable", revision, branch, localPath: root, projectType, projectTypeEvidence,
    documentation,
    languages: sorted(languages), toolchains: sorted(toolchains), checks, evidence: evidence.slice(0, 300),
    languageEvidence, toolchainEvidence,
    packageDirectories: [...packages].sort(), workspace, complete };
}

export function buildProjectContext(project: ProjectRecord, declarations: ContextDeclarations = {}, at = new Date().toISOString(), inspect = true): ProjectContext {
  const fields = Object.fromEntries(DECLARATION_FIELDS.map(key => [key, unknown<string[]>()])) as unknown as ProjectContext["fields"];
  for (const key of DECLARATION_FIELDS) {
    if (declarations[key]?.length) fields[key] = fact(declarations[key], "declared", ["operator"], at);
  }
  const source = `project:${project.id}`;
  Object.assign(fields, {
    name: fact(project.name, "declared", [source], project.updatedAt),
    slug: fact(project.slug, "declared", [source], project.updatedAt),
    purpose: fact(project.description, "declared", [source], project.updatedAt),
    lifecycle: fact(project.status, "declared", [source], project.updatedAt),
    owner: fact(project.projectLeadAgentId, "declared", [source], project.updatedAt),
  });
  const inspections = project.repositories.map(repo => inspect ? inspectRepository(repo) : { fingerprint: null, access: "unverified", languages: [], toolchains: [], checks: [], evidence: [], languageEvidence: [], toolchainEvidence: [], packageDirectories: [], workspace: false, complete: false } as Inspection);
  const repositories = project.repositories.map((repo, index): ContextRepository => {
    const inspection = inspections[index];
    const src = [repo.url];
    const files = (paths: string[]) => paths.slice(0, 30).map(path => `${repo.url}#${path}`);
    const access = inspection.access === "unverified" ? unknown<string>() : fact(inspection.access, "verified", src, at);
    return { id: repositoryId(repo.url), url: repo.url, role: fact(repo.role, "declared", [source], at),
      branch: fact(inspection.branch, "verified", src, at),
      defaultBranch: fact(repo.defaultBranch, "declared", [source], project.updatedAt),
      localPath: fact(inspection.localPath, "verified", src, at),
      access, revision: fact(inspection.revision, "verified", src, at),
      documentation: fact(inspection.documentation, "verified", src, at),
      languages: fact(inspection.languages, "discovered", files(inspection.languageEvidence), at),
      toolchains: fact(inspection.toolchains, "discovered", files(inspection.toolchainEvidence), at),
      checks: fact(inspection.checks, "discovered", inspection.checks.flatMap(c => [
        `${repo.url}#${c.directory}/${c.evidence}`,
        ...(c.runnerEvidence ? [`${repo.url}#${c.runnerEvidence}`] : []),
      ]), at),
      fingerprint: inspection.fingerprint };
  });
  if (fields.projectType.state === "unknown" && inspections.length === 1 && inspections[0].projectType) {
    fields.projectType = fact([inspections[0].projectType], "discovered",
      [`${project.repositories[0].url}#${inspections[0].projectTypeEvidence}`], at);
  }
  if (fields.architecture.state === "unknown") {
    const readable = inspections.filter(i => i.access === "readable");
    const shape = project.repositories.length > 1 ? "multi-repository" :
      readable[0]?.workspace || (readable[0]?.packageDirectories.length ?? 0) > 1 ? "monorepo" :
      readable[0]?.complete && readable[0].packageDirectories.length === 1 ? "single-package" : undefined;
    if (shape) fields.architecture = fact([shape], project.repositories.length > 1 ? "declared" : "discovered", project.repositories.map(r => r.url), at);
  }
  return { version: 1, packageCheckIdentityVersion: 1, projectId: project.id, fields, repositories, refreshedAt: at };
}

export function contextDeclarations(context?: ProjectContext): ContextDeclarations {
  const declarations: ContextDeclarations = {};
  if (context) for (const key of DECLARATION_FIELDS) {
    const item = context.fields[key];
    if (item.state === "declared" && item.value && item.sources.includes("operator")) declarations[key] = item.value;
  }
  return declarations;
}

/** A snapshot remains visible after it expires, but cannot be used as verified evidence. */
export function currentProjectContext(project: ProjectRecord, now = Date.now()): ProjectContext {
  const stored = project.projectContext;
  if (!stored) {
    // Legacy records have no discovery timestamp. Do not silently turn a read into a fresh verification.
    const context = buildProjectContext({ ...project, repositories: project.repositories.map(r => ({ ...r, url: r.url })) }, {}, new Date(0).toISOString(), false);
    return context;
  }
  const context = structuredClone(stored);
  const source = [`project:${project.id}`];
  context.fields.name = fact(project.name, "declared", source, project.updatedAt);
  context.fields.slug = fact(project.slug, "declared", source, project.updatedAt);
  context.fields.purpose = fact(project.description, "declared", source, project.updatedAt);
  context.fields.lifecycle = fact(project.status, "declared", source, project.updatedAt);
  context.fields.owner = fact(project.projectLeadAgentId, "declared", source, project.updatedAt);
  const age = now - Date.parse(context.refreshedAt);
  const expired = !Number.isFinite(age) || age < 0 || age > MAX_AGE_MS;
  const stale = (item: ContextFact<unknown>) => {
    if (item.state === "discovered" || item.state === "verified") {
      item.previousState = item.state;
      item.state = "stale";
    }
  };
  let changed = expired;
  for (const entry of context.repositories) {
    const repo = project.repositories.find(r => r.url === entry.url);
    const mismatch = !repo || inspectRepository(repo).fingerprint !== entry.fingerprint;
    if (expired || mismatch) {
      changed = true;
      for (const key of ["role", "branch", "defaultBranch", "localPath", "access", "revision", "documentation", "languages", "toolchains", "checks"] as const) stale(entry[key]);
    }
  }
  if (changed) { stale(context.fields.architecture); stale(context.fields.projectType); }
  return context;
}

export type ContextAudience = "planning" | "execution" | "shipment" | "operator";
const AUDIENCE_FIELDS: Record<ContextAudience, readonly DeclarationField[]> = {
  planning: ["objective", "workOrder", "projectType", "architecture", "scope", "nonGoals", "constraints", "approvals", "resources", "risks", "blockers", "decisions"],
  execution: ["objective", "projectType", "architecture", "scope", "nonGoals", "constraints", "approvals", "resources", "services", "compatibility", "risks", "blockers", "decisions"],
  shipment: ["objective", "deployment", "compatibility", "testStrategy", "coverageGaps", "acceptanceEvidence", "shipmentDefinition", "risks", "blockers", "decisions"],
  operator: DECLARATION_FIELDS,
};
export function projectContextForAudience(project: ProjectRecord, audience: ContextAudience, repositoryUrl?: string) {
  const context = currentProjectContext(project);
  const fields = Object.fromEntries(AUDIENCE_FIELDS[audience].map(key => [key, context.fields[key]]));
  return { projectId: project.id, name: context.fields.name, slug: context.fields.slug, purpose: context.fields.purpose,
    lifecycle: context.fields.lifecycle, owner: context.fields.owner, fields,
    repositories: repositoryUrl ? context.repositories.filter(repo => repo.url === repositoryUrl) : context.repositories };
}

export function parseContextDeclarations(input: unknown): ContextDeclarations {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new Error("Context declarations must be an object.");
  const result: ContextDeclarations = {};
  for (const [key, value] of Object.entries(input)) {
    if (!(DECLARATION_FIELDS as readonly string[]).includes(key)) throw new Error(`Unknown context field: ${key}.`);
    if (!Array.isArray(value) || value.length > 30 || value.some(v => typeof v !== "string" || !v.trim() || v.length > 1000)) {
      throw new Error(`Context field ${key} must be a list of up to 30 nonempty strings of at most 1000 characters.`);
    }
    if (key === "projectType" && value.some(v => !["application", "service", "library", "SDK", "infrastructure", "pipeline", "tooling", "embedded target"].includes(String(v).trim()))) {
      throw new Error("Project type must name a software artifact.");
    }
    result[key as DeclarationField] = value.map(v => (v as string).trim());
  }
  return result;
}

/** Refresh discovery while retaining the operator's original declaration timestamps. */
export function refreshProjectContext(project: ProjectRecord, patch: ContextDeclarations = {}): ProjectContext {
  const previous = project.projectContext;
  const at = new Date().toISOString();
  const declarations = { ...contextDeclarations(previous), ...patch };
  const context = buildProjectContext(project, declarations, at);
  if (previous) for (const repo of context.repositories) {
    const old = previous.repositories.find(entry => entry.url === repo.url);
    if (old) repo.id = old.id;
  }
  if (previous) for (const key of DECLARATION_FIELDS) {
    if (!(key in patch) && previous.fields[key].state === "declared" && previous.fields[key].sources.includes("operator")) context.fields[key] = previous.fields[key];
  }
  return context;
}

/** A portable project moved its checkout. Keep declarations and invalidate the old evidence. */
export function relocateProjectContext(context: ProjectContext, oldUrl: string, newUrl: string): ProjectContext {
  const result = structuredClone(context);
  const invalidate = (item: ContextFact<unknown>) => {
    item.sources = item.sources.map(source => source === oldUrl || source.startsWith(oldUrl + "#")
      ? newUrl + source.slice(oldUrl.length) : source);
    if (item.state === "discovered" || item.state === "verified") {
      item.previousState = item.state;
      item.state = "stale";
    }
  };
  for (const repo of result.repositories) {
    if (repo.url !== oldUrl) continue;
    repo.url = newUrl;
    // The portable link keeps its identity when its location changes.
    repo.fingerprint = null;
    for (const key of ["role", "branch", "defaultBranch", "localPath", "access", "revision", "documentation", "languages", "toolchains", "checks"] as const) {
      invalidate(repo[key]);
    }
  }
  invalidate(result.fields.architecture);
  invalidate(result.fields.projectType);
  return result;
}

/** Refresh stale discovery before a decision, without inventing facts for inaccessible repositories. */
export function ensureProjectContext(store: Store, project: ProjectRecord): ProjectRecord {
  const context = currentProjectContext(project);
  const stale = Object.values(context.fields).some(item => item.state === "stale") ||
    context.repositories.some(repo => [repo.branch, repo.localPath, repo.access, repo.revision,
      repo.documentation, repo.languages, repo.toolchains, repo.checks].some(item => item.state === "stale"));
  if (!project.projectContext || !project.projectContext.packageCheckIdentityVersion || stale) {
    return store.updateProject(project.id, { projectContext: refreshProjectContext(project) });
  }
  return project;
}

/** A preview binds the facts it saw, ignoring observation timestamps alone. */
export function projectFactsFingerprint(facts: ReturnType<typeof projectContextForAudience>): string {
  return createHash("sha256").update(JSON.stringify(facts, (key, value) =>
    ["observedAt", "verifiedAt", "refreshedAt"].includes(key) ? undefined : value)).digest("hex");
}
