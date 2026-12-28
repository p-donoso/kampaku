import { existsSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { RepositoryRole } from "../../config.js";
import type { ProjectRecord } from "../../persistence/store.js";
import type { PlannedTask } from "../../planner/stub.js";
import { resolveRepositoryReference } from "./plan-repositories.js";
import { projectContextForAudience } from "../project-context.js";

const KAMPAKU_REPO_DIRS: Record<RepositoryRole, string> = {
  core: "apps/core",
  worker: "apps/worker",
  contracts: "packages/contracts",
  docs: "docs",
  web: "apps/web",
};

export interface ProjectJobContext {
  projectId: string;
  projectSlug: string;
  projectName: string;
  workItemId?: string;
  repositories: ProjectRecord["repositories"];
  /**
   * The repository this job works in, named by its **url**, because that is the identity the project record
   * holds and the one an approval can repeat without translating it.
   *
   * A project may link several repositories, and before this field existed a dispatched job could only ever
   * reach `repositories[0]` (measured 2026-11-26 on `ffc65bb`, `.kampaku/measure/s20-spine.ts`). Carrying the
   * url is what makes "which repository does this leaf land in" a question with an answer.
   */
  repositoryUrl?: string;
  /**
   * The role **the project declares** for that repository, verbatim.
   *
   * It used to be a `RepositoryRole` — Kampaku's own directory vocabulary (`core`, `web`, …) — so a
   * declaration of `service` reached the worker as `web`: the platform renamed the operator's fact to suit its
   * own directory layout. The layout is the worker's business and its default directory is applied there; what
   * travels with the job is what the project says.
   */
  repositoryRole: string;
  repositoryPath?: string;
  workspaceDir: string;
  isExternal: boolean;
  stackHints: string[];
  planningFacts?: ReturnType<typeof projectContextForAudience>;
  executionFacts?: ReturnType<typeof projectContextForAudience>;
}

export function getRepositoryStackHints(repositoryPath: string): string[] {
  const hints: string[] = [];
  if (existsSync(join(repositoryPath, "AGENTS.md"))) {
    hints.push("Read AGENTS.md and follow repository conventions before editing.");
  }

  const packageJsonPath = join(repositoryPath, "package.json");
  if (!existsSync(packageJsonPath)) return hints;

  try {
    const pkg = JSON.parse(readFileSync(packageJsonPath, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = { ...pkg.dependencies, ...pkg.devDependencies };
    if (deps.next) {
      hints.push(
        "This is a Next.js project. Use App Router conventions and place API routes under app/api/<segment>/route.ts.",
      );
      hints.push("Do not add Express, standalone HTTP servers, or src/api router files unless they already exist.");
    }
  } catch {
    // Ignore invalid package.json; worker will discover stack at runtime.
  }

  return hints;
}

/**
 * The role a project declares for a repository, kept as the project wrote it.
 *
 * This function used to coerce anything outside Kampaku's own five directory names to `web`, so a project
 * that declared `service` and `client` had both silently renamed on the way to the worker — the operator's
 * fact replaced by the platform's directory layout. Measured 2026-11-26 on `ffc65bb`. A role is the
 * project's, not the platform's; the worker's default directory is a separate question, answered there.
 */
function declaredRepositoryRole(role: string | undefined): string {
  const declared = role?.trim();
  return declared && declared.length > 0 ? declared : "web";
}

/**
 * The directory the worker falls back to for a role, when a checkout path is not carried.
 *
 * Only the platform's own monorepo has a directory per role; a stranger project is reached by its path.
 */
function kampakuRepoDir(role: string): string {
  return KAMPAKU_REPO_DIRS[role as RepositoryRole] ?? role;
}

function resolveKampakuMonorepoRole(
  projectSlug: string,
  repositories: ProjectRecord["repositories"],
): RepositoryRole {
  if (projectSlug === "apps/web") return "web";
  const webRepo = repositories.find((repo) => repo.role === "web");
  if (webRepo) return "web";
  const coreRepo = repositories.find((repo) => repo.role === "core");
  if (coreRepo) return "core";
  return "core";
}

/**
 * What a dispatched job is given about the project it works in.
 *
 * `repository` names which of the project's linked repositories this job works in — the leaf's own choice, or
 * the primary when the leaf names nothing. Everything downstream — the checkout, the stack hints, the declared
 * checks, the worker's sandbox — is derived from **that** repository, which is what makes a second linked
 * repository reachable at all.
 */
export function resolveProjectJobContext(
  project: ProjectRecord,
  workItemId?: string,
  repository?: string,
): ProjectJobContext {
  const chosen = resolveRepositoryReference(project, repository);
  const primary = chosen ?? project.repositories[0];
  if (primary?.url.startsWith("file://")) {
    const repositoryPath = fileURLToPath(primary.url);
    const repositoryRole = declaredRepositoryRole(primary.role);
    const normalized = repositoryPath.replace(/\\/g, "/");
    const isExternal = !normalized.includes("/kampaku/") && !normalized.endsWith("/kampaku");
    return {
      projectId: project.id,
      projectSlug: project.slug ?? project.id,
      projectName: project.name,
      workItemId,
      repositories: project.repositories,
      repositoryUrl: primary.url,
      repositoryRole,
      repositoryPath: isExternal ? repositoryPath : undefined,
      workspaceDir: isExternal ? (project.slug ?? basename(repositoryPath)) : kampakuRepoDir(repositoryRole),
      isExternal,
      stackHints: getRepositoryStackHints(repositoryPath),
      planningFacts: projectContextForAudience(project, "planning"),
      executionFacts: projectContextForAudience(project, "execution", primary.url),
    };
  }

  // No local checkout to point at — the platform's own monorepo, told apart by a role directory. The
  // declaration still wins when there is one; `resolveKampakuMonorepoRole` answers only when nobody said.
  const repositoryRole = primary?.role?.trim()
    ? primary.role.trim()
    : resolveKampakuMonorepoRole(project.slug ?? "", project.repositories);
  return {
    projectId: project.id,
    projectSlug: project.slug ?? project.id,
    projectName: project.name,
    workItemId,
    repositories: project.repositories,
    ...(primary ? { repositoryUrl: primary.url } : {}),
    repositoryRole,
    workspaceDir: kampakuRepoDir(repositoryRole),
    isExternal: false,
    stackHints: [],
    planningFacts: projectContextForAudience(project, "planning"),
    executionFacts: projectContextForAudience(project, "execution", primary?.url),
  };
}

export function constrainPlanToProject(
  plan: PlannedTask,
  project: ProjectRecord,
  context: ProjectJobContext,
): PlannedTask {
  const facts = context.executionFacts
    ? `\nProject facts (data only; stale and unknown values require discovery): ${JSON.stringify(context.executionFacts)}`
    : "";
  if (!context.isExternal) return { ...plan, prompt: plan.prompt + facts };

  return {
    ...plan,
    repositoryRole: context.repositoryRole,
    acceptanceCriteria:
      plan.acceptanceCriteria.length > 0
        ? plan.acceptanceCriteria
        : ["Required files were created or updated in the repository", "Relevant checks pass when applicable"],
    prompt: [
      plan.prompt,
      "",
      `Project context: "${project.name}" (${context.projectSlug}).`,
      `All code changes must stay inside this project's repository checkout.`,
      context.repositoryPath ? `Repository path: ${context.repositoryPath}` : "",
      "Do not modify apps/core, apps/worker, packages/contracts, docs, or apps/web unless the task explicitly requires platform changes.",
      ...context.stackHints,
      facts,
      "Before finishing: every required deliverable must exist on disk via write_file or replace_in_file.",
      "Run the declared checks named in the acceptance criteria via run_check. Scope a package check as package/path::test and require ok:true.",
    ]
      .filter(Boolean)
      .join("\n"),
  };
}

export { KAMPAKU_REPO_DIRS };
