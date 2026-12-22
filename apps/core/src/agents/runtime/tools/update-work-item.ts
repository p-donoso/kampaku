import type { KampakuToolContext } from "./index.js";
import type { PmStore, WorkItemStatus } from "../../../persistence/pm-store.js";
import { rollupParentWorkItemStatuses } from "../../../application/pm/work-item-parent-rollup.js";
import { PmStoreError } from "../../../persistence/pm-store.js";
import { assertManualDoneAllowed, hasManualDoneEvidence, resolveManualDoneActor } from "../../../application/pm/done-honesty.js";
import { ensurePhaseAuditorAfterLeafDone } from "../../../application/pm/phase-auditor-gate.js";
import { assertWorkItemMutationScope } from "./authorization.js";
import { cancelJobsForWorkItem } from "../../../application/jobs/work-item-jobs.js";

export interface UpdateWorkItemArgs {
  work_item_id: string;
  title?: string;
  description?: string;
  status?: WorkItemStatus;
  assignee_slug?: string | null;
  parent_work_item_id?: string | null;
}

export function executeUpdateWorkItem(
  ctx: KampakuToolContext,
  args: UpdateWorkItemArgs,
  scope?: { agentId?: string },
): {
  id: string;
  title: string;
  status: WorkItemStatus;
  assigneeSlug: string | null;
  parentId: string | null;
  cancelledJobs?: string[];
} {
  const existing = ctx.pmStore.getWorkItem(args.work_item_id);
  if (!existing) {
    throw new Error(`Work item not found: ${args.work_item_id}`);
  }
  if (scope?.agentId) {
    assertWorkItemMutationScope(ctx.agentStore, ctx.pmStore, ctx.store, scope.agentId, existing);
    if (args.parent_work_item_id) {
      const parent = ctx.pmStore.getWorkItem(args.parent_work_item_id);
      if (!parent || parent.projectId !== existing.projectId) {
        throw new Error("Parent work item must belong to the same project.");
      }
      assertWorkItemMutationScope(ctx.agentStore, ctx.pmStore, ctx.store, scope.agentId, parent);
    }
  }

  // **A settled item keeps its history.** A new scope expansion is a new plan, not a rewrite of the titles,
  // descriptions or states of completed/cancelled tasks; repurposing them remaps old jobs to new titles and
  // lets closure reuse stale evidence (suite 25 `s25r46` beat 7, F-296).
  if (existing.status === "done" || existing.status === "cancelled") {
    const rewritesIdentity =
      (args.title !== undefined && args.title !== existing.title) ||
      (args.description !== undefined && args.description !== existing.description) ||
      (args.status !== undefined && args.status !== existing.status);
    if (rewritesIdentity) {
      throw new Error(
        `Work item ${existing.id} is settled (${existing.status}): it keeps its history. ` +
          "Create a new plan/work item with submit_intent instead of repurposing a settled item.",
      );
    }
  }

  try {
    const patch: Parameters<PmStore["updateWorkItem"]>[1] = {};
    if (args.title !== undefined) patch.title = args.title;
    if (args.description !== undefined) patch.description = args.description;
    if (args.status !== undefined) {
      // **Only execution may put a leaf in progress.** Measured 2026-12-22 on suite 25 `s25r59` beat 5
      // (F-331): the lead set `wi-init` to `in_progress` through this tool (which stored status with no goal
      // and no job), then every `execute_work_item`/step refused "Task is already executing", and the session
      // looped to its 96-call limit with 0 jobs. The status is a consequence of `execute_work_item` creating
      // the goal+job, never something an editor sets by hand.
      if (args.status === "in_progress") {
        throw new Error(
          "Work items enter in_progress only when execution starts through execute_work_item. " +
            "update_work_item cannot set in_progress directly: use execute_work_item to queue the leaf, " +
            "or leave it todo until it is released.",
        );
      }
      if (args.status === "done") {
        const agent = scope?.agentId ? ctx.agentStore.getAgentBySlugOrId(scope.agentId) : undefined;
        const actor = resolveManualDoneActor(agent?.slug);
        assertManualDoneAllowed(actor);
        if (actor === "auditor") {
          const evidence = ctx.journalStore?.listForWorkItem(existing.id) ?? [];
          if (!hasManualDoneEvidence(evidence)) {
            throw new Error(
              "Auditor closure requires a completion report, phase gate, or deliverable audit entry in the work-item journal.",
            );
          }
        }
      }
      patch.status = args.status;
    }
    if (args.assignee_slug !== undefined) {
      if (args.assignee_slug === null) {
        patch.assigneeAgentId = undefined;
      } else {
        const agent = ctx.agentStore.getAgentBySlugOrId(args.assignee_slug);
        if (!agent) throw new Error(`Agent not found: ${args.assignee_slug}`);
        patch.assigneeAgentId = agent.id;
      }
    }
    if (args.parent_work_item_id !== undefined) {
      patch.parentId = args.parent_work_item_id === null ? undefined : args.parent_work_item_id;
    }

    const updated = ctx.pmStore.updateWorkItem(args.work_item_id, patch);
    if (!updated) throw new Error(`Work item not found: ${args.work_item_id}`);

    // Cancelling the record has to cancel the work (suite 13, BOARD F-096 / F-126): a job queued beneath a
    // cancelled item used to stay leasable and run to `succeeded`.
    const cancelledJobs =
      args.status === "cancelled" ? cancelJobsForWorkItem(ctx.store, updated.id) : [];

    if (args.status === "done" || args.status === "cancelled") {
      if (args.status === "done") {
        ensurePhaseAuditorAfterLeafDone(ctx.pmStore, ctx.agentStore, ctx.store, updated.id, ctx.journalStore);
      }
      rollupParentWorkItemStatuses(ctx.pmStore, updated.id);
    }

    const assigneeSlug = updated.assigneeAgentId
      ? ctx.agentStore.getAgentBySlugOrId(updated.assigneeAgentId)?.slug ?? null
      : null;

    return {
      id: updated.id,
      title: updated.title,
      status: updated.status,
      assigneeSlug,
      parentId: updated.parentId ?? null,
      cancelledJobs: cancelledJobs.map((job) => job.jobId),
    };
  } catch (error) {
    if (error instanceof PmStoreError) {
      throw new Error(error.message);
    }
    throw error;
  }
}

export const UPDATE_WORK_ITEM_TOOL = {
  type: "function" as const,
  function: {
    name: "update_work_item",
    description:
      "Update an existing open work item: cancel duplicates, reassign to another agent, reparent under a container, or refine title/description of open work. Settled (done/cancelled) items keep their history and cannot be repurposed; for new scope use submit_intent to apply a new plan.",
    parameters: {
      type: "object",
      properties: {
        work_item_id: {
          type: "string",
          description: "Work item UUID.",
        },
        title: {
          type: "string",
          description: "New title.",
        },
        description: {
          type: "string",
          description: "New description or acceptance-criteria notes.",
        },
        status: {
          type: "string",
          enum: ["backlog", "todo", "blocked", "done", "cancelled"],
          description:
            "New status for an open refinement; use cancelled to retire duplicate tasks. in_progress is set " +
            "only by execute_work_item when the leaf is released.",
        },
        assignee_slug: {
          type: ["string", "null"],
          description: "Agent slug to assign, or null to clear.",
        },
        parent_work_item_id: {
          type: ["string", "null"],
          description: "Parent container work item UUID, or null for root.",
        },
      },
      required: ["work_item_id"],
    },
  },
};
