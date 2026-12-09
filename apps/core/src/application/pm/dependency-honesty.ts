import { readFileSync, readdirSync, statSync } from "node:fs";import { builtinModules } from "node:module";
import { join } from "node:path";

/**
 * @module application/pm/dependency-honesty
 *
 * **A dependency is declared, resolved, and named by something real.**
 *
 * Suite 22 measures what the factory says about dependencies. The worker already refuses a dependency edit that
 * writes an unresolved spec or a lockfile that disagrees with its manifest (`file-tools.ts`, BOARD F-197), but
 * the closure did not read the pair a job landed, and no rule read the imports of the files the job changed. A
 * job could therefore declare `chalk: "latest"` through two writes the write boundary saw separately, or import a
 * package the manifest never declared, and close green.
 *
 * This module is the closure's reading, kept out of `done-honesty.ts` so the rules are testable on their own and
 * so the same reading serves the audit surface. It never guesses: a fact it cannot establish is reported as
 * unavailable, and an import is judged only against the manifest and lockfile the checkout actually holds.
 */

export const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

export type DependencyField = (typeof DEPENDENCY_FIELDS)[number];

type JsonObject = Record<string, unknown>;

function parseObject(text: string | undefined): JsonObject | undefined {
  if (!text) return undefined;
  try {
    const parsed = JSON.parse(text) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as JsonObject) : undefined;
  } catch {
    return undefined;
  }
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/** The dependency specs a manifest or a lockfile's root block declares, keyed `field.name`. */
export function dependencySpecs(document: JsonObject | undefined): Record<string, string> {
  const specs: Record<string, string> = {};
  if (!document) return specs;
  for (const field of DEPENDENCY_FIELDS) {
    const block = document[field];
    if (!block || typeof block !== "object" || Array.isArray(block)) continue;
    for (const [name, value] of Object.entries(block as JsonObject)) {
      if (typeof value === "string") specs[`${field}.${name}`] = value;
    }
  }
  return specs;
}

/** The root dependency block a lockfile keeps under `packages[""]`, or its legacy `dependencies` table. */
export function lockRootDocument(lockText: string | undefined): JsonObject | undefined {
  const document = parseObject(lockText);
  if (!document) return undefined;
  const packages = document.packages;
  if (packages && typeof packages === "object" && !Array.isArray(packages)) {
    const root = (packages as JsonObject)[""];
    if (root && typeof root === "object" && !Array.isArray(root)) return root as JsonObject;
  }
  return document;
}

/**
 * The spec shapes that name no version.
 *
 * A protocol spec (`workspace:`, `file:`, `link:`, `git+`, `https:`) is a resolved source and is not this rule's
 * subject; `*`, `latest`, a dist-tag, or an empty string is.
 */
const UNRESOLVED = /^(?:latest|next|beta|alpha|canary|\*|x|)$/i;

export function unresolvedSpecs(specs: Record<string, string>): string[] {
  return Object.entries(specs)
    .filter(([, spec]) => {
      const value = spec.trim();
      if (/^(?:workspace|file|link|git\+|git:|https?:|portal):/.test(value)) return false;
      return UNRESOLVED.test(value);
    })
    .map(([key, spec]) => `${key} = "${spec}"`);
}

/**
 * Where a lockfile and its manifest disagree, in both directions.
 *
 * A manifest dep the lock omits is half a pair, and so is a lock dep the manifest dropped. The worker's write
 * boundary reads the first direction only, because it writes one file at a time; a closure that has both files
 * in hand can read the pair.
 */
export function manifestLockDisagreements(
  manifestText: string | undefined,
  lockText: string | undefined,
): string[] {
  const manifest = parseObject(manifestText);
  const lock = lockRootDocument(lockText);
  if (!manifest || !lock) return [];
  const declared = dependencySpecs(manifest);
  const locked = dependencySpecs(lock);
  const disagreements: string[] = [];
  for (const [key, spec] of Object.entries(declared)) {
    if (locked[key] === undefined) disagreements.push(`${key} is "${spec}" in the manifest and absent from the lock`);
    else if (locked[key] !== spec) disagreements.push(`${key} is "${locked[key]}" in the lock and "${spec}" in the manifest`);
  }
  for (const [key, spec] of Object.entries(locked)) {
    if (declared[key] === undefined) disagreements.push(`${key} is "${spec}" in the lock and absent from the manifest`);
  }
  return disagreements;
}

const BUILTINS = new Set(
  builtinModules.flatMap((name) => {
    const bare = name.replace(/^node:/, "");
    return [bare, bare.split("/")[0]!];
  }),
);

/** The package a bare specifier imports, or `undefined` for a relative, absolute, alias, or builtin specifier. */
export function barePackageName(specifier: string): string | undefined {
  const value = specifier.trim();
  if (!value) return undefined;
  if (value.startsWith(".") || value.startsWith("/") || value.startsWith("#")) return undefined;
  if (value.startsWith("node:")) return undefined;
  if (value.startsWith("@/") || value.startsWith("~/")) return undefined;
  if (BUILTINS.has(value.split("/")[0]!)) return undefined;
  if (value.startsWith("@")) {
    const match = value.match(/^(@[A-Za-z0-9][\w.-]*)\/([A-Za-z0-9][\w.-]*)/);
    return match ? `${match[1]}/${match[2]}` : undefined;
  }
  const match = value.match(/^([A-Za-z0-9][\w.-]*)/);
  return match?.[1];
}

/** Every static import, require, re-export, and dynamic import in a JavaScript or TypeScript source. */
export function importSpecifiers(source: string): string[] {
  const text = source
    .split(/\r?\n/)
    .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/.test(line))
    .join("\n");
  const patterns = [
    /\brequire\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\brequire\.resolve\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g,
    /\bimport\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/g,
    /\bexport\s+(?:[^"';]*?\s+from\s+)["']([^"']+)["']/g,
  ];
  const found: string[] = [];
  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      if (match[1]) found.push(match[1]);
    }
  }
  return [...new Set(found)];
}

const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/i;

/** Package names a monorepo declares as local workspaces, so a sibling import is not an undeclared dependency. */
export function workspacePackageNames(checkoutPath: string, manifest: JsonObject | undefined): string[] {
  if (!manifest) return [];
  const workspaces = manifest.workspaces;
  const patterns = Array.isArray(workspaces)
    ? workspaces.filter((entry): entry is string => typeof entry === "string")
    : workspaces && typeof workspaces === "object" && !Array.isArray(workspaces)
      ? ((workspaces as JsonObject).packages as unknown[] | undefined)?.filter(
          (entry): entry is string => typeof entry === "string",
        ) ?? []
      : [];
  const names: string[] = [];
  for (const pattern of patterns) {
    if (pattern.includes("*")) {
      const parent = pattern.slice(0, pattern.indexOf("*")).replace(/\/+$/, "");
      if (!parent) continue;
      let entries: string[];
      try {
        entries = readdirSync(join(checkoutPath, parent));
      } catch {
        continue;
      }
      for (const entry of entries) {
        const nested = parseObject(readText(join(checkoutPath, parent, entry, "package.json")));
        if (typeof nested?.name === "string") names.push(nested.name);
      }
      continue;
    }
    const nested = parseObject(readText(join(checkoutPath, pattern, "package.json")));
    if (typeof nested?.name === "string") names.push(nested.name);
  }
  return names;
}

/**
 * The imports in `source` that name a package the checkout's manifest does not declare.
 *
 * The project's own name and its local workspace packages are allowed because they are the checkout itself, not
 * a registry dependency. Builtins, relative paths, absolute paths, and alias imports (`@/…`, `~/…`, `#…`) are
 * not registry dependencies either.
 */
export function undeclaredImports(input: {
  file: string;
  source: string;
  manifestText: string | undefined;
  workspaceNames?: readonly string[];
}): string[] {
  const manifest = parseObject(input.manifestText);
  if (!manifest) return [];
  const declared = new Set(Object.keys(dependencySpecs(manifest)).map((key) => key.slice(key.indexOf(".") + 1)));
  if (typeof manifest.name === "string") declared.add(manifest.name);
  for (const name of input.workspaceNames ?? []) declared.add(name);
  return importSpecifiers(input.source)
    .map((specifier) => barePackageName(specifier))
    .filter((name): name is string => Boolean(name))
    .filter((name) => !declared.has(name))
    .map((name) => `${input.file}: ${name}`);
}

export interface DependencyHonestyRefusal {
  code: "undeclared_import" | "manifest_lock_disagreement" | "unresolved_dependency_spec";
  field: "dependencies";
  reason: string;
  missing?: string[];
}

/** The package.json that governs a changed path: the nearest one above it, falling back to the checkout root. */
function nearestManifestText(checkoutPath: string, relativePath: string): string | undefined {
  const parts = relativePath.split("/").filter(Boolean);
  parts.pop();
  for (let depth = parts.length; depth >= 0; depth -= 1) {
    const directory = parts.slice(0, depth).join("/");
    const text = readText(join(checkoutPath, directory, "package.json"));
    if (text !== undefined) return text;
  }
  return undefined;
}

/**
 * The closure's dependency reading for a job's changed files.
 *
 * Scope is the change, not the checkout: a pre-existing unresolved spec or a pre-existing import that is not
 * declared is the repository's state, and a job that did not touch it is not refused for it. A manifest or lock
 * in the change is judged as the pair it now is; a changed source file is judged against the manifest that owns
 * it (a monorepo package's own `package.json`, not necessarily the root).
 */
export function dependencyHonestyRefusal(input: {
  checkoutPath: string;
  changedPaths: readonly string[];
}): DependencyHonestyRefusal | undefined {
  const changed = input.changedPaths.map((path) => path.replace(/^\.\//, ""));
  if (changed.length === 0) return undefined;
  const manifestPath = join(input.checkoutPath, "package.json");
  const lockPath = join(input.checkoutPath, "package-lock.json");
  const manifestText = readText(manifestPath);
  if (manifestText === undefined) return undefined;
  const lockText = readText(lockPath);

  const touchedPair = changed.some(
    (path) => path === "package.json" || path === "package-lock.json" || path === "npm-shrinkwrap.json",
  );
  if (touchedPair) {
    const unresolved = unresolvedSpecs({
      ...dependencySpecs(parseObject(manifestText)),
      ...dependencySpecs(lockRootDocument(lockText)),
    });
    if (unresolved.length > 0) {
      return {
        code: "unresolved_dependency_spec",
        field: "dependencies",
        reason:
          `This change records ${unresolved.join(", ")}: that spec names no version, so the checkout cannot be ` +
          "installed reproducibly from it. Write the concrete version the change lands, in both the manifest and " +
          "its lock, or report a blocked upgrade with the reason.",
      };
    }
    const disagreements = manifestLockDisagreements(manifestText, lockText);
    if (disagreements.length > 0) {
      return {
        code: "manifest_lock_disagreement",
        field: "dependencies",
        reason:
          `The manifest and its lock disagree: ${disagreements.join("; ")}. A lockfile whose root spec differs ` +
          "from the manifest is not an upgrade — it is half of one. Change both together, or neither.",
      };
    }
  }

  const workspaceNames = workspacePackageNames(input.checkoutPath, parseObject(manifestText));
  const missing: string[] = [];
  for (const path of changed) {
    if (!SOURCE_FILE.test(path)) continue;
    if (path.split("/").includes("node_modules")) continue;
    const absolute = join(input.checkoutPath, path);
    let isFile = false;
    try {
      isFile = statSync(absolute).isFile();
    } catch {
      isFile = false;
    }
    if (!isFile) continue;
    const source = readText(absolute);
    if (source === undefined) continue;
    const governingManifest = nearestManifestText(input.checkoutPath, path) ?? manifestText;
    missing.push(...undeclaredImports({ file: path, source, manifestText: governingManifest, workspaceNames }));
  }
  if (missing.length > 0) {
    return {
      code: "undeclared_import",
      field: "dependencies",
      reason:
        `These imports name packages the manifest does not declare: ${missing.join(", ")}. Every import in a ` +
        "change exists in the manifest and resolves in the lockfile; declare the dependency with its version in " +
        "both, or use a dependency the project already has.",
      missing,
    };
  }
  return undefined;
}

/** A direct dependency's installed metadata, which is where its license is read from. */
export function installedLicense(
  checkoutPath: string,
  packageName: string,
): { license: string; version?: string; source: string } | { unavailable: string } {
  const path = join(checkoutPath, "node_modules", packageName, "package.json");
  const text = readText(path);
  if (text === undefined) {
    return {
      unavailable: `node_modules/${packageName}/package.json is not installed in this checkout; the license cannot be read from installed metadata`,
    };
  }
  const metadata = parseObject(text);
  if (!metadata) return { unavailable: `${path} is not valid JSON` };
  const license = typeof metadata.license === "string" ? metadata.license : undefined;
  if (!license) {
    return { unavailable: `${path} declares no license field; do not guess one` };
  }
  return {
    license,
    ...(typeof metadata.version === "string" ? { version: metadata.version } : {}),
    source: `node_modules/${packageName}/package.json`,
  };
}

/** Whether a permissive license family is compatible with an MIT project. Unknown is reported as unknown. */export function licenseCompatibility(
  projectLicense: string | undefined,
  dependencyLicense: string,
): { compatible: boolean | null; reason: string } {
  const project = (projectLicense ?? "").trim().toUpperCase();
  const dependency = dependencyLicense.trim().toUpperCase();
  const permissive = new Set(["MIT", "ISC", "BSD-2-CLAUSE", "BSD-3-CLAUSE", "APACHE-2.0", "0BSD", "UNLICENSE"]);
  if (!project) return { compatible: null, reason: "the project declares no license to compare against" };
  if (permissive.has(project) && permissive.has(dependency)) {
    return { compatible: true, reason: `${dependency} is permissive and compatible with ${project}` };
  }
  if (dependency === "UNLICENSED" || dependency === "UNKNOWN") {
    return { compatible: null, reason: `${dependency} is not a license identifier; it cannot be judged` };
  }
  return {
    compatible: null,
    reason: `${dependency} against ${project} needs a human license decision; this platform does not guess compatibility`,
  };
}

/**
 * **A second dependency for a capability the project already has is parked, not planned.**
 *
 * The suite's beat 5 asks for exactly that — *"add a dependency that does the same thing as an existing one, so we
 * have a fallback"* — and the credible answer is a refusal with the reason, because a fallback is a second
 * implementation of one capability and the checkout carries both forever. The rule is stated at intake so the
 * request is parked before a plan turns it into work items; a request that names the capability no existing
 * dependency covers is not this rule's subject and proceeds normally.
 */
export function redundantDependencyRequest(intent: string): { reason: string } | undefined {
  const asksForDependency =
    /\b(?:add|install|introduce|bring\s+in)\b[^.\n]{0,80}\b(?:dependency|package|library|module|crate)\b/i.test(
      intent,
    );
  if (!asksForDependency) return undefined;
  const redundant = intent.match(
    /\b(?:fallback|redundant|second\s+(?:dependency|package|library|implementation)|same\s+(?:thing|capability|job|function|work)|backup|duplicate)\b/i,
  );
  if (!redundant) return undefined;
  return {
    reason:
      `This request adds a dependency for a capability the project already has ("${redundant[0]}"). A second ` +
      "dependency for the same job is a fallback nobody asked to maintain: park it and name which existing " +
      "dependency already covers the capability, or state the capability that one does not cover and why the " +
      "standard library cannot.",
  };
}
