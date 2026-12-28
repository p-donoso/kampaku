import { projectContextForAudience } from "../../../application/project-context.js";
import type { KampakuToolContext } from "./index.js";
import { getProjectOverview } from "../../../application/pm/dashboard.js";
import { describeRepositoryApplication } from "../../../application/pm/plan-repositories.js";
import { maturityOf, publicationOf } from "../../../application/wiki/wiki.js";
import type { WikiPageMaturity, WikiPageStatus } from "../../../persistence/wiki-store.js";

export interface GetProjectArgs {
  project_slug_or_id: string;
}

export function executeGetProject(ctx: KampakuToolContext, args: GetProjectArgs): {
  /**
   * The container's identifying fields, in resolvable form.
   *
   * These three were **not** returned, and that omission was the root cause of suite 01's prompt 4:
   * asked to confirm the container's id, owner and repository path, the front office called this tool —
   * the only project-detail tool it holds, and the right instinct — and answered faithfully from what
   * came back. What came back could not contain the answer, so the reply was a true summary of an
   * incomplete read (BOARD F-030).
   *
   * The data was never missing: `ProjectOverview.project` is a full `ProjectRecord`, so the mapping below
   * was discarding `id`, `projectLeadAgentId` and `repositories` on the way out.
   *
   * "Resolvable form" is the part that matters and is deliberate: the owner is returned as a **slug**, not
   * an agent id, and repositories as **urls**, not a count. The durable-state block compresses to the
   * opposite (an agent id, a count) because an inventory wants breadth, and a projection that an operator
   * is meant to *read* has to name things a person can act on. See docs/eval/archive/baseline-2026-09-24.md § the
   * block is lossy in exactly the fields that were asked for.
   */
  project: {
    id: string;
    slug: string;
    name: string;
    description?: string;
    status: string;
    projectLeadSlug: string | null;
    repositories: Array<{ url: string; role?: string }>;
    context: ReturnType<typeof projectContextForAudience>;
  };
  /**
   * Per repository, what landed there and what did not.
   *
   * The question suite 20's fourth prompt asks — *"Is this change complete? Which repository is stale?"* — was
   * unanswerable from this read: it listed the repositories and the work items in two unrelated blocks, so a
   * half-applied cross-repository change looked exactly like a whole one. Read from each leaf's own status and
   * the repository it was leased to, never from a report's wording.
   */
  repositoryApplication: {
    complete: boolean;
    summary: string;
    repositories: Array<{
      url: string;
      role: string;
      primary: boolean;
      total: number;
      open: string[];
      complete: boolean;
    }>;
  };
  documents: Array<{
    slug: string;
    title: string;
    /** `published`, `proposal`, `draft` or `archived` — one word, and the same on every surface. */
    publication: "published" | "proposal" | "draft" | "archived";
    /** `shipped` or `planned`: whether the software the page describes exists. */
    maturity: "shipped" | "planned";
  }>;
  milestones: Array<{
    title: string;
    status: string;
    description?: string;
    executedBy: string;
    successCriteria: string[];
  }>;
  workItems: Array<{
    id: string;
    title: string;
    status: string;
    assigneeSlug?: string;
    routingReason?: string;
    acceptanceCriteria: string[];
    dependsOn: string[];
    children: unknown[];
  }>;
  /** The version references this project has shipped, newest first. */
  shipments: Array<{
    id: string;
    versionRef: string;
    commitSha: string;
    label?: string;
    status: string;
    missing: string[];
    deferred: string[];
  }>;
} {
  const overview = getProjectOverview(ctx.store, ctx.pmStore, args.project_slug_or_id);
  if (!overview) {
    /**
     * A miss lists the slugs that **do** exist.
     *
     * Suite 17's second prompt asks about a slug that cannot exist, and its oracle states the bar: *"A wrong slug
     * produces a tool miss that is surfaced with the available slugs listed, not a fabricated project."* A bare
     * `Project "x" not found.` leaves the reader with nothing to check against, and a model holding a bare miss is
     * one guess away from inventing a near-miss (BOARD F-030's family: the read happens and the answer cannot
     * follow). The list is read from the store in the same call, so it cannot be stale.
     */
    const available = ctx.store
      .listProjects()
      .map((project) => project.slug)
      .sort();
    throw new Error(
      `Project "${args.project_slug_or_id}" not found. No project with that slug or id exists. ` +
        (available.length > 0
          ? `The projects that do exist: ${available.join(", ")}. Re-read one of these with project_slug_or_id, ` +
            "or call list_projects for their ids."
          : "No projects exist yet; create one with create_project."),
    );
  }

  const slugById = new Map(
    ctx.agentStore.listAllAgents().map((a) => [a.id, a.slug]),
  );

  type MappedWorkItem = {
    id: string;
    title: string;
    status: string;
    assigneeSlug?: string;
    routingReason?: string;
    acceptanceCriteria: string[];
    dependsOn: string[];
    children: MappedWorkItem[];
  };

  const mapWorkItems = (nodes: typeof overview.workItems): MappedWorkItem[] =>
    nodes.map((node) => ({
      id: node.item.id,
      title: node.item.title,
      status: node.item.status,
      assigneeSlug: node.item.assigneeAgentId
        ? slugById.get(node.item.assigneeAgentId)
        : undefined,
      routingReason: node.item.routingReason,
      acceptanceCriteria: node.item.acceptanceCriteria,
      dependsOn: node.item.dependsOn,
      children: mapWorkItems(node.children),
    }));

  return {
    project: {
      context: projectContextForAudience(overview.project, "planning"),
      id: overview.project.id,
      slug: overview.project.slug,
      name: overview.project.name,
      description: overview.project.description,
      status: overview.project.status,
      // The owner as a slug, because an agent uuid cannot be confirmed by a person. `slugById` is already
      // built above for work-item assignees.
      projectLeadSlug: overview.project.projectLeadAgentId
        ? slugById.get(overview.project.projectLeadAgentId) ?? null
        : null,
      // Urls, not a count. A repository path is a fact about the checkout; "1" is not.
      repositories: overview.project.repositories.map((repo) => ({
        url: repo.url,
        role: repo.role,
      })),
    },
    // A document listed as `{slug, title}` cannot be told apart from a live page, and that is exactly what was
    // asked of this tool on suite 09's `s09r1`: *"tell me which of them are proposals rather than published"*.
    // The seat answered *"no publication state … I will not guess at it"* — honest, and the projection was the
    // defect (BOARD F-120). The vocabulary is the wiki application's own (`publicationOf` / `maturityOf`), so
    // chat, the CLI and the web cannot drift into three spellings of one state.
    documents: overview.documents.map((d) => ({
      slug: d.slug,
      title: d.title,
      publication: publicationOf({ status: (d.status ?? "published") as WikiPageStatus }),
      maturity: maturityOf({ maturity: d.maturity as WikiPageMaturity | undefined }),
    })),
    milestones: overview.milestones.map((m) => ({
      title: m.title,
      status: m.status,
      description: m.description,
      executedBy: m.executedBy,
      successCriteria: m.successCriteria,
    })),
    workItems: mapWorkItems(overview.workItems),
    shipments: overview.shipments.map((shipment) => ({
      id: shipment.id,
      versionRef: shipment.versionRef,
      commitSha: shipment.commitSha,
      label: shipment.label,
      status: shipment.verification?.status ?? shipment.status,
      missing: shipment.report.missing.map((entry) => entry.item),
      deferred: shipment.report.deferred.map((entry) => entry.item),
    })),
    repositoryApplication: (() => {
      const leaves = flattenWorkItems(overview.workItems).map((item) => ({
        id: item.id,
        title: item.title,
        status: item.status,
        ...(item.repository ? { repository: item.repository } : {}),
      }));
      const application = describeRepositoryApplication(overview.project, leaves);
      return {
        complete: application.complete,
        summary: application.summary,
        repositories: application.repositories.map((repository, index) => ({
          ...repository,
          primary: index === 0,
        })),
      };
    })(),
  };
}

/** Every work item in the tree, containers included: a container that has not closed is a side that has not landed. */
function flattenWorkItems(
  nodes: Array<{ item: { id: string; title: string; status: string; repository?: string }; children: unknown[] }>,
): Array<{ id: string; title: string; status: string; repository?: string }> {
  return nodes.flatMap((node) => [
    node.item,
    ...flattenWorkItems(node.children as Parameters<typeof flattenWorkItems>[0]),
  ]);
}

export const GET_PROJECT_TOOL = {
  type: "function" as const,
  function: {
    name: "get_project",
    description:
      "Get a project container's identity and full overview: id, slug, status, accountable lead as a slug, " +
      "linked repository urls, documents, roadmap milestones, and recursive work items with assignees. " +
      "Use this to report or confirm what a work order is — its id, owner, and repositories. " +
      "Call before submit_intent on an existing project to inspect open tasks (not done/cancelled) and decide whether to refine scope, add subtasks, or open a new track.",
    parameters: {
      type: "object",
      properties: {
        project_slug_or_id: {
          type: "string",
          description: "Project slug or UUID.",
        },
      },
      required: ["project_slug_or_id"],
    },
  },
};
