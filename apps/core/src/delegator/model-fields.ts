import type { PlannedWorkItem } from "./types.js";

/** Keep model criteria aligned with an explicitly enumerated domain record in the project order. */
export function alignDeclaredModelFields(items: PlannedWorkItem[], description: string | undefined): PlannedWorkItem[] {
  const match = /\b([a-z][a-z0-9_]*)\s*\(\s*([a-z][a-z0-9_]*(?:\s*,\s*[a-z][a-z0-9_]*){1,})\s*\)/i.exec(description ?? "");
  if (!match?.[1] || !match[2]) return items;
  const entity = match[1].replace(/s$/i, "");
  const fields = match[2].split(",").map(field => field.trim());
  return items.map(item => {
    if (!/\bmodel\b/i.test(item.title) || !item.title.toLowerCase().includes(entity.toLowerCase())) return item;
    return { ...item, acceptance_criteria: item.acceptance_criteria?.map(criterion =>
      /\b(?:fields?|properties|attributes|contains)\b/i.test(criterion)
        ? `${entity} model contains exactly these fields: ${fields.join(", ")}.` : criterion) };
  });
}
