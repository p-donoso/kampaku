import { z } from "zod";

/**
 * The role a task is filed under, as the **project** declares it.
 *
 * This was an enum of Kampaku's own directory names (`core`, `worker`, `contracts`, `docs`, `web`), which is
 * the platform's layout, not a project's vocabulary. A project that declares `service` and `client` could not
 * be described by it, and the role it did declare was coerced to `web` on the way to the worker — a fact
 * replaced by a default. Measured 2026-11-26 on `ffc65bb` (`.kampaku/measure/s20-spine.ts`). The platform's
 * directory layout is still applied, but in the worker, where the fallback belongs.
 */
export const plannedTaskSchema = z.object({
  title: z.string().min(1),
  prompt: z.string().min(1),
  repositoryRole: z.string().min(1),
  acceptanceCriteria: z.array(z.string()).default([]),
  /** Paths this job must not write; the plan's freeze, already derived where it could be. */
  frozenPaths: z.array(z.string()).default([]),
  /** Declared deliverable paths that already exist at dispatch (a retry of landed work, F-261). */
  declaredDeliverables: z.array(z.string()).optional(),
});

export const plannerOutputSchema = z.object({
  tasks: z.array(plannedTaskSchema).length(1),
});

export type PlannedTask = z.infer<typeof plannedTaskSchema>;

export function planWithStub(objective: string, repositoryRole: string = "core"): PlannedTask {
  return {
    title: objective.slice(0, 120),
    prompt: objective,
    repositoryRole,
    acceptanceCriteria: ["Task completed without errors"],
    frozenPaths: [],
  };
}
