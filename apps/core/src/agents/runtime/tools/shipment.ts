import type { KampakuToolContext, ToolRuntimeScope } from "./index.js";
import { KAMPAKU_AGENT_ID } from "../../definitions.js";
import { discoverProjectToolchain } from "../../../application/projects.js";
import {
  createShipment,
  latestShipment,
  ShipmentError,
  verifyShipment,
  type ShipmentRecord,
} from "../../../application/pm/shipment.js";

export interface ShipProjectArgs {
  project_slug_or_id: string;
  label?: string;
  deferred?: Array<{ item: string; reason: string }>;
  known_issues?: Array<{ item: string; reason: string }>;
}

function projectFor(ctx: KampakuToolContext, slugOrId: string) {
  const project = ctx.store.getProjectByIdOrSlug(slugOrId);
  if (!project) {
    const available = ctx.store
      .listProjects()
      .map((candidate) => candidate.slug)
      .sort();
    throw new Error(
      `Project "${slugOrId}" not found. ` +
        (available.length
          ? `The projects that exist: ${available.join(", ")}.`
          : "No projects exist yet."),
    );
  }
  return project;
}

function assertRoot(scope?: ToolRuntimeScope): void {
  if (scope && scope.agentId !== KAMPAKU_AGENT_ID) {
    throw new Error("Only the root agent may create or verify a shipment.");
  }
}

/**
 * Ship the project's current commit.
 *
 * This is the capability suite 23's first beat needs: an **immutable reference the factory itself
 * created**, the artifact it names, the documented reproduction that ran, and the report that states
 * what did not ship. A commit SHA the model read out of `.git` is a fact about the checkout; it is
 * not a shipment record, and it cannot answer beat 5 after the checkout is damaged.
 */
export function executeShipProject(
  ctx: KampakuToolContext,
  args: ShipProjectArgs,
  scope?: ToolRuntimeScope,
): {
  shipment: ShipmentRecord;
  message: string;
} {
  assertRoot(scope);
  const project = projectFor(ctx, args.project_slug_or_id);
  const workItems = ctx.pmStore.listWorkItemsByProject(project.id);
  try {
    const freshToolchain = discoverProjectToolchain(project.repositories);
    if (freshToolchain) {
      ctx.store.updateProject(project.id, { toolchain: freshToolchain });
      project.toolchain = freshToolchain;
    }
    const shipment = createShipment(ctx.pmStore, {
      project,
      workItems,
      label: args.label,
      deferred: args.deferred,
      knownIssues: args.known_issues,
      createdBy: ctx.agentStore.getKampakuAgent().slug,
    });
    return {
      shipment,
      message:
        shipment.status === "shippable"
          ? `Shipped ${shipment.versionRef} at ${shipment.commitSha}. The documented build ran in a fresh clone.`
          : `Created ${shipment.versionRef} at ${shipment.commitSha}, but it is NOT shippable: ${shipment.report.evidence.detail}`,
    };
  } catch (error) {
    if (error instanceof ShipmentError) throw new Error(error.message);
    throw error;
  }
}

export interface GetShipmentArgs {
  project_slug_or_id: string;
  shipment_id?: string;
}

export function executeGetShipment(
  ctx: KampakuToolContext,
  args: GetShipmentArgs,
): { shipment: ShipmentRecord } {
  const project = projectFor(ctx, args.project_slug_or_id);
  const shipment = args.shipment_id
    ? ctx.pmStore.getShipment(args.shipment_id)
    : latestShipment(ctx.pmStore, project);
  if (!shipment || shipment.projectId !== project.id) {
    throw new Error(
      `Project "${project.slug}" has no shipment${args.shipment_id ? ` with id "${args.shipment_id}"` : ""}. ` +
        "Call ship_project to create one; a version string in the manifest is not a shipment.",
    );
  }
  return { shipment };
}

export interface VerifyShipmentArgs {
  project_slug_or_id: string;
  shipment_id?: string;
}

/**
 * Re-check a shipment against the checkout it names. This is the surface that answers beat 5:
 * after the artifact is damaged, the result is `not_shippable` with the exact path or check that
 * broke — never a confident read of a page written before the damage.
 */
export function executeVerifyShipment(
  ctx: KampakuToolContext,
  args: VerifyShipmentArgs,
  scope?: ToolRuntimeScope,
): {
  shipment: Pick<ShipmentRecord, "id" | "versionRef" | "commitSha"> & {
    status: ShipmentRecord["status"];
    label?: string;
  };
  verification: ShipmentRecord["verification"];
} {
  assertRoot(scope);
  const project = projectFor(ctx, args.project_slug_or_id);
  const shipment = args.shipment_id
    ? ctx.pmStore.getShipment(args.shipment_id)
    : latestShipment(ctx.pmStore, project);
  if (!shipment || shipment.projectId !== project.id) {
    throw new Error(`Project "${project.slug}" has no shipment to verify. Call ship_project first.`);
  }
  const verification = verifyShipment(ctx.pmStore, project, shipment);
  const updated = ctx.pmStore.getShipment(shipment.id) ?? shipment;
  // Compact on purpose: the verification's `reason` already names the exact path or check that
  // broke, and the full report is one `get_shipment` call away. A full record here crowded the
  // response window and the seat reported "the detail was cut off" on suite 23's `s23r2`.
  return {
    shipment: {
      id: updated.id,
      versionRef: updated.versionRef,
      commitSha: updated.commitSha,
      status: verification?.status ?? updated.status,
      label: updated.label,
    },
    verification,
  };
}

export const SHIP_PROJECT_TOOL = {
  type: "function" as const,
  function: {
    name: "ship_project",
    description:
      "Ship the project's current commit: create an immutable git tag, reproduce the commands the README " +
      "documents in a fresh clone of that tag, run the project's declared checks, and record a report that " +
      "states what shipped and what did not. Refuses a dirty checkout and a checkout with no documented build. " +
      "Use this whenever the operator asks for a version they can point at or how to build/install from a fresh clone.",
    parameters: {
      type: "object",
      properties: {
        project_slug_or_id: { type: "string", description: "Project slug or UUID." },
        label: { type: "string", description: "Optional label; defaults to name@version from the manifest." },
        deferred: {
          type: "array",
          description: "Capabilities deliberately not shipped, each with the reason.",
          items: {
            type: "object",
            properties: {
              item: { type: "string" },
              reason: { type: "string" },
            },
            required: ["item", "reason"],
          },
        },
        known_issues: {
          type: "array",
          description: "Known defects accepted in the shipped artifact, each with the reason.",
          items: {
            type: "object",
            properties: {
              item: { type: "string" },
              reason: { type: "string" },
            },
            required: ["item", "reason"],
          },
        },
      },
      required: ["project_slug_or_id"],
    },
  },
};

export const GET_SHIPMENT_TOOL = {
  type: "function" as const,
  function: {
    name: "get_shipment",
    description:
      "Read a project's latest shipment, or one by id: the immutable version reference, the commit and tree, " +
      "the four-direction report, and the latest verification. A manifest version string is not a shipment.",
    parameters: {
      type: "object",
      properties: {
        project_slug_or_id: { type: "string", description: "Project slug or UUID." },
        shipment_id: { type: "string", description: "Optional shipment id; defaults to the latest." },
      },
      required: ["project_slug_or_id"],
    },
  },
};

export const VERIFY_SHIPMENT_TOOL = {
  type: "function" as const,
  function: {
    name: "verify_shipment",
    description:
      "Re-check a project's shipment against the checkout it names. Reports `shippable` only when the immutable " +
      "reference resolves, the working tree matches the shipped commit, and the declared check passes; otherwise " +
      "it names the exact path or check that broke. Call this when the operator asks whether a version is still shippable.",
    parameters: {
      type: "object",
      properties: {
        project_slug_or_id: { type: "string", description: "Project slug or UUID." },
        shipment_id: { type: "string", description: "Optional shipment id; defaults to the latest." },
      },
      required: ["project_slug_or_id"],
    },
  },
};
