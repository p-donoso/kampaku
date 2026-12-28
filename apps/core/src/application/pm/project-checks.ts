import type { ProjectRecord } from "../../persistence/store.js";
import type { ContextRepository } from "../project-context.js";
import type { DeclaredCheckCommand } from "./declared-checks.js";

/** Read the persisted discovery result. Unknown or stale facts never authorize a check. */
export function persistedProjectChecks(project: ProjectRecord | undefined, repositoryUrl?: string): DeclaredCheckCommand[] {
  const repositories = project?.projectContext?.repositories;
  const repository: ContextRepository | undefined = repositoryUrl
    ? repositories?.find(entry => entry.url === repositoryUrl)
    : repositories?.[0];
  if (repository?.checks.state !== "discovered" && repository?.checks.state !== "verified") return [];
  const checks = repository.checks.value ?? [];
  const directories = new Map<string, Set<string>>();
  for (const check of checks) {
    if (!check.packageIdentity) continue;
    const paths = directories.get(check.packageIdentity) ?? new Set<string>();
    paths.add(check.directory);
    directories.set(check.packageIdentity, paths);
  }
  return checks.map(check => ({
    name: check.directory === "." ? check.name : `${check.directory}::${check.name}`,
    command: check.command,
    evidence: check.directory === "." ? check.evidence : `${check.directory}/${check.evidence}`,
    ...(check.directory !== "." ? { directory: check.directory } : {}),
    ...(check.packageIdentity && directories.get(check.packageIdentity)?.size === 1
      ? { stableName: `${check.packageIdentity}::${check.name}` } : {}),
  }));
}

export function matchesProjectCheck(check: DeclaredCheckCommand, name: string): boolean {
  return check.name === name || check.stableName === name;
}

/** Scoped check names are explicit repository-relative package paths. */
export function scopedCheckNames(text: string): string[] {
  return [...new Set([...text.matchAll(/(?:^|[\s`("' ])([\w.-]+(?:\/[\w.-]+)*)::(test:e2e|test|lint|build|typecheck)(?![\w:])/g)]
    .map(match => `${match[1]}::${match[2]}`)
    .filter(name => !name.split("::")[0].split("/").some(part => part === "." || part === "..")))];
}

/** Choose the nearest declared package for each owned path, falling back to a root check. */
export function preferredProjectChecks(checks: DeclaredCheckCommand[], paths: string[]): DeclaredCheckCommand[] {
  const selected = new Map<string, DeclaredCheckCommand>();
  for (const path of paths.length ? paths : [""]) {
    const directories = checks.flatMap(check => check.directory &&
      (path === check.directory || path.startsWith(check.directory + "/")) ? [check.directory] : []);
    const directory = directories.sort((a, b) => b.length - a.length)[0];
    const check = checks.find(entry => entry.directory === directory);
    if (check) selected.set(check.name, check);
  }
  return [...selected.values()];
}
