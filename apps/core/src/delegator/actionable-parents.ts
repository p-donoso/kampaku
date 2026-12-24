import type { PlannedWorkItem } from "./types.js";

/** Keep implementation tasks executable when a model nests another task beneath them. */
export function separateActionableParents(items: PlannedWorkItem[]): PlannedWorkItem[] {
  const byTitle = new Map(items.map(item => [item.title.toLowerCase(), item]));
  const actionable = (item: PlannedWorkItem) =>
    /^(?:initialize|implement|add|write|run|build|configure|create|fix|update|test)\b/i.test(item.title);
  return items.map(item => {
    let parent = item.parent_ref ? byTitle.get(item.parent_ref.toLowerCase()) : undefined;
    if (!parent || !actionable(parent)) return item;
    const dependencies = [...(item.depends_on ?? [])];
    const seen = new Set([item.title.toLowerCase()]);
    while (parent && actionable(parent) && !seen.has(parent.title.toLowerCase())) {
      seen.add(parent.title.toLowerCase());
      if (!dependencies.some(title => title.toLowerCase() === parent!.title.toLowerCase())) dependencies.push(parent.title);
      const next: string | undefined = parent.parent_ref;
      parent = next ? byTitle.get(next.toLowerCase()) : undefined;
    }
    return { ...item, parent_ref: parent?.title, depends_on: dependencies };
  });
}
