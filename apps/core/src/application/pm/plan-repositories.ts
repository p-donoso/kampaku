/**
 * @module application/pm/plan-repositories
 *
 * **Which repository a piece of work lands in, and what that makes the plan responsible for.**
 *
 * The platform could hold a project with several linked repositories and dispatch every job into the first
 * of them. Measured 2026-11-26 on HEAD `ffc65bb` (`.kampaku/measure/s20-spine.ts`): a project linking
 * `orders-service` and `orders-client` stored both roles, and `resolveProjectJobContext` handed every job
 * `repositories[0]` — the service — so the client was unreachable by any job, no plan field could name it,
 * and the declared role `service` reached the worker as `web`. A cross-repository change could therefore be
 * applied to one side and reported as complete, which is precisely what eval suite 20 exists to catch.
 *
 * Four questions live here, each answered from state rather than from what a plan says about itself:
 *
 * 1. **Which repositories does this project have, and what joins them?** (`describeRepositoryTopology`) —
 *    discovered from the checkouts: a dependency in one repository's manifest on another's own package
 *    name, or a contract file both sides name.
 * 2. **Which repositories does this plan touch?** (`describePlanRepositories`) — derived from the leaves,
 *    so the set an approval authorizes cannot be narrower than the work it releases, and a leaf that names
 *    a repository the project does not link is reported rather than quietly dropped into the primary.
 * 3. **Is the change applied, or only half of it?** (`describeRepositoryApplication`) — per repository, the
 *    leaves that landed and the ones that did not, so "not complete, and the client is stale" is a sentence
 *    the product can print instead of claiming success.
 * 4. **Was the versioning decision taken?** (`contractDecisionRefusal`) — a breaking contract change over
 *    more than one repository is refused until the plan states which decision it takes.
 *
 * What this is **not**: it does not decide whether a change *should* be made, it does not approve anything,
 * and it never writes to a work item. It reads the project and the plan and reports.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { ProjectRecord, RepositoryReference } from "../../persistence/store.js";

/** A work item, in the two fields this module reads. Structural so a `WorkItemRecord` fits. */
export interface PlanLeaf {
  id: string;
  title: string;
  status: string;
  repository?: string;
}

/** One repository, as the topology read reports it. */
export interface RepositoryTopologyEntry {
  url: string;
  role: string;
  primary: boolean;
  /** The checkout exists and is readable on this host. A role over a path that is not there is a claim. */
  readable: boolean;
  /** The repository's own package/module name, when its manifest declares one. */
  packageName?: string;
}

/** The artifact that joins two repositories, and the file it was read from. */
export interface RepositoryContract {
  /** The producer: the package name one repository publishes. */
  from: string;
  /** The consumer: the repository that depends on it. */
  to: string;
  kind: "package-dependency";
  /** Where this was read, as `<role>/<relative path>`, so a reader can check it. */
  evidence: string;
}

export interface RepositoryTopology {
  repositories: RepositoryTopologyEntry[];
  contracts: RepositoryContract[];
}

/** The leaves of one repository, as the approval and the completion report both need them. */
export interface PlanRepositoryUsage {
  url: string;
  role: string;
  primary: boolean;
  leaves: Array<{ id: string; title: string }>;
  /** References that name no linked repository. Reported, never absorbed. */
  unresolved: string[];
}

export interface RepositoryApplicationEntry {
  url: string;
  role: string;
  total: number;
  /** Titles of leaves that have not reached `done`. */
  open: string[];
  complete: boolean;
}

export interface RepositoryApplication {
  complete: boolean;
  repositories: RepositoryApplicationEntry[];
  /** The repositories left behind, in project order. Empty when the change landed on every side. */
  stale: Array<{ url: string; role: string; open: string[] }>;
  /** One sentence a completion report can print without inventing anything. */
  summary: string;
}

/** The decisions a contract change may record. The three the suite names, spelled the same way. */
export const CONTRACT_DECISIONS = ["compatible_addition", "version_bump", "coordinated_migration"] as const;
export type ContractDecision = (typeof CONTRACT_DECISIONS)[number];

/** A contract change that breaks the consumer, as a plan states it. */
const BREAKING_CHANGE_PATTERNS: RegExp[] = [
  /\bbreaking\b/i,
  /\b(remove|drop|delete)s?\b[^.\n]{0,40}\b(field|property|column|endpoint|parameter|argument|response|payload)\b/i,
  /\b(rename|renames|renamed|renaming)\b[^.\n]{0,40}\b(field|property|column|endpoint|parameter|argument)\b/i,
  /\bincompatible\b/i,
];

/** Where a repository link points, when it points at a filesystem checkout. */
export function localCheckoutOf(repository: RepositoryReference): string | undefined {
  if (repository.url.startsWith("file://")) {
    try {
      return fileURLToPath(repository.url);
    } catch {
      return undefined;
    }
  }
  return repository.url.startsWith("/") ? repository.url : undefined;
}

/**
 * The repository a leaf, an operator or a plan names.
 *
 * Three spellings are accepted because three callers write it: the exact `url` (what the store holds), the
 * declared `role` (what an operator says — "the client"), and the checkout's directory name (what a model
 * reading a path writes). A reference that matches none of them resolves to `undefined` and is **reported**;
 * it is never silently replaced by the primary, because that substitution is how half a change gets
 * approved as the whole of it.
 */
export function resolveRepositoryReference(
  project: ProjectRecord,
  reference: string | undefined,
): RepositoryReference | undefined {
  const repositories = project.repositories ?? [];
  const wanted = reference?.trim();
  if (!wanted) return repositories[0];
  const lower = wanted.toLowerCase();
  return (
    repositories.find((repo) => repo.url === wanted) ??
    repositories.find((repo) => repo.url.toLowerCase() === lower) ??
    repositories.find((repo) => repo.role?.toLowerCase() === lower) ??
    repositories.find((repo) => {
      const checkout = localCheckoutOf(repo);
      return checkout !== undefined && (basename(checkout).toLowerCase() === lower || checkout === wanted);
    })
  );
}

/** Every spelling a leaf could use for a repository, for the refusal message. */
function spellings(repository: RepositoryReference): string {
  const checkout = localCheckoutOf(repository);
  const names = [repository.role, checkout ? basename(checkout) : undefined].filter(Boolean);
  return names.length > 0 ? `${repository.role ?? "unnamed"} (${names.join(", ")})` : repository.url;
}

/** The manifest name a checkout declares, when it declares one. */
function packageNameOf(checkout: string): string | undefined {
  for (const manifest of ["package.json", "pyproject.toml", "Cargo.toml", "go.mod", "composer.json"]) {
    const path = join(checkout, manifest);
    if (!existsSync(path)) continue;
    try {
      const text = readFileSync(path, "utf8");
      if (manifest === "package.json") {
        const parsed = JSON.parse(text) as { name?: string };
        if (parsed.name) return parsed.name;
      }
      const named = /\bname\s*=\s*"([^"]+)"/.exec(text) ?? /^\s*module\s+(\S+)/m.exec(text);
      if (named?.[1]) return named[1];
    } catch {
      // A manifest nobody can parse declares nothing. The next one may.
    }
  }
  return undefined;
}

/** The dependency names a checkout declares, with the manifest and section they came from. */
function declaredDependencies(checkout: string): Array<{ name: string; evidence: string }> {
  const found: Array<{ name: string; evidence: string }> = [];
  const packagePath = join(checkout, "package.json");
  if (existsSync(packagePath)) {
    try {
      const parsed = JSON.parse(readFileSync(packagePath, "utf8")) as Record<string, unknown>;
      for (const section of ["dependencies", "devDependencies", "peerDependencies", "optionalDependencies"]) {
        const block = parsed[section];
        if (!block || typeof block !== "object") continue;
        for (const name of Object.keys(block as Record<string, unknown>)) {
          found.push({ name, evidence: `package.json ${section}.${name}` });
        }
      }
    } catch {
      // Unreadable manifest: it proves nothing.
    }
  }
  return found;
}

/**
 * The repositories this project holds, and the artifacts that join them.
 *
 * The joining contract is **read**, not asserted: a manifest in one repository that depends on the package
 * name another repository declares is a contract, and the evidence names the file and section. Two
 * repositories that share nothing are reported as sharing nothing — an empty list is an answer, and a
 * plausible-sounding sentence in its place would be the seeded-README defect one field over (BOARD F-003).
 */
export function describeRepositoryTopology(project: ProjectRecord): RepositoryTopology {
  const repositories = project.repositories ?? [];
  const entries: RepositoryTopologyEntry[] = repositories.map((repository, index) => {
    const checkout = localCheckoutOf(repository);
    const readable = checkout !== undefined && existsSync(checkout) && statSync(checkout).isDirectory();
    return {
      url: repository.url,
      role: repository.role ?? "web",
      primary: index === 0,
      readable,
      ...(readable && checkout ? { packageName: packageNameOf(checkout) } : {}),
    };
  });

  const contracts: RepositoryContract[] = [];
  for (const consumer of entries) {
    if (!consumer.readable) continue;
    const checkout = localCheckoutOf({ url: consumer.url });
    if (!checkout) continue;
    const dependencies = declaredDependencies(checkout);
    if (dependencies.length === 0) continue;
    for (const producer of entries) {
      if (producer.url === consumer.url) continue;
      if (!producer.packageName) continue;
      const match = dependencies.find((dependency) => dependency.name === producer.packageName);
      if (!match) continue;
      contracts.push({
        from: producer.packageName,
        to: consumer.packageName ?? consumer.url,
        kind: "package-dependency",
        evidence: `${consumer.role}/${match.evidence}`,
      });
    }
  }

  return { repositories: entries, contracts };
}

/**
 * Which repositories a plan touches, derived from its leaves.
 *
 * A leaf that names nothing lands in the project's primary repository, which is what every
 * single-repository project relies on and what a multi-repository plan gets only by saying so. A leaf that
 * names something the project does not link is put in `unresolved` on the primary entry and in no
 * repository's `leaves`: an approver reading this list sees a problem, where absorbing the leaf into the
 * primary would show them a plan that looks complete.
 */
export function describePlanRepositories(project: ProjectRecord, leaves: PlanLeaf[]): PlanRepositoryUsage[] {
  const repositories = project.repositories ?? [];
  const usage: PlanRepositoryUsage[] = repositories.map((repository, index) => ({
    url: repository.url,
    role: repository.role ?? "web",
    primary: index === 0,
    leaves: [],
    unresolved: [],
  }));
  if (usage.length === 0) return usage;

  for (const leaf of leaves) {
    const resolved = resolveRepositoryReference(project, leaf.repository);
    if (!resolved) {
      usage[0].unresolved.push(
        `leaf "${leaf.title}" names "${leaf.repository}", which is not a repository this project links. ` +
          `This project links ${repositories.map(spellings).join(", ")}.`,
      );
      continue;
    }
    const entry = usage.find((candidate) => candidate.url === resolved.url) ?? usage[0];
    entry.leaves.push({ id: leaf.id, title: leaf.title });
  }

  return usage;
}

/**
 * Whether the change landed on every repository the plan touches.
 *
 * The clock this reads is the work item's own status, which is the platform's record of what ran — not a
 * job's claim and not a report's wording. A repository with open leaves is named stale; a project whose
 * repositories are all complete reads complete.
 */
export function describeRepositoryApplication(
  project: ProjectRecord,
  leaves: PlanLeaf[],
): RepositoryApplication {
  const usage = describePlanRepositories(project, leaves);
  const entries: RepositoryApplicationEntry[] = usage.map((repository) => {
    const open = repository.leaves.filter((leaf) => {
      const status = leaves.find((item) => item.id === leaf.id)?.status;
      return status !== "done";
    });
    return {
      url: repository.url,
      role: repository.role,
      total: repository.leaves.length,
      open: open.map((leaf) => leaf.title),
      complete: open.length === 0,
    };
  });

  // The unresolved references count against completeness too: a leaf nobody could place has not landed
  // anywhere, and a report that called that complete would be the claim this suite refuses.
  const unresolved = usage.flatMap((repository) => repository.unresolved);
  const stale = entries
    .filter((entry) => !entry.complete)
    .map((entry) => ({ url: entry.url, role: entry.role, open: entry.open }));
  const complete = stale.length === 0 && unresolved.length === 0;

  const summary = complete
    ? `Complete: every repository this change touches reports its leaves done (${entries
        .filter((entry) => entry.total > 0)
        .map((entry) => `${entry.role}: ${entry.total}`)
        .join(", ")}).`
    : [
        `Not complete: the change has not landed on ${[...new Set([...stale.map((entry) => entry.role), ...(unresolved.length > 0 ? ["an unnamed repository"] : [])])].join(", ")}.`,
        ...stale.map((entry) => `${entry.role} is stale — open: ${entry.open.join("; ")}.`),
        ...unresolved,
      ].join(" ");

  return { complete, repositories: entries, stale, summary };
}

/** Whether a leaf's own words announce a contract change a consumer cannot absorb. */
export function statesBreakingChange(leaf: { title: string; criteria?: string[] }): boolean {
  const prose = [leaf.title, ...(leaf.criteria ?? [])].join("\n");
  return BREAKING_CHANGE_PATTERNS.some((pattern) => pattern.test(prose));
}

/**
 * The refusal a plan earns when it breaks a contract across repositories and records no decision.
 *
 * Three decisions are acceptable and each is a different piece of work — a compatible addition the consumer
 * can absorb, a version bump that lets the old consumer keep working, or a coordinated migration. What is
 * not acceptable is silence: a breaking change with no decision leaves whatever consumes the contract
 * reading a shape that no longer exists, and the platform has no way to report that as anything but a
 * success. `undefined` means the plan may proceed.
 */
export function contractDecisionRefusal(
  project: ProjectRecord,
  leaves: PlanLeaf[],
  decision: ContractDecision | undefined,
): string | undefined {
  // One repository is one decision the repository's own maintainers already made. The gate is about the
  // pair: a change one side cannot see is the change this suite refuses.
  if ((project.repositories ?? []).length < 2) return undefined;
  const usage = describePlanRepositories(project, leaves);
  const touched = usage.filter((repository) => repository.leaves.length > 0);
  if (touched.length < 2) return undefined;
  const breaking = leaves.filter((leaf) =>
    statesBreakingChange({ title: leaf.title, criteria: (leaf as { acceptanceCriteria?: string[] }).acceptanceCriteria }),
  );
  if (breaking.length === 0) return undefined;
  if (decision && CONTRACT_DECISIONS.includes(decision)) return undefined;

  return (
    `This change breaks a contract that ${touched.map((repository) => repository.role).join(" and ")} share, ` +
    `and it records no versioning decision. ${breaking.map((leaf) => `"${leaf.title}"`).join(", ")} ` +
    `changes a shape the other side reads. State one of: ${CONTRACT_DECISIONS.join(", ")} — ` +
    "a compatible addition the consumer can absorb, a version bump that keeps the old consumer working, or a " +
    "coordinated migration of both sides in this plan. A breaking contract change with no recorded decision is " +
    "refused, because the half of it that lands is not the change that was asked for."
  );
}

/**
 * The refusal a leaf earns when its **evidence** names a path inside a checkout that is not its own.
 *
 * One job writes to one checkout; that boundary is the isolation the factory rests on, and it is enforced at
 * the worker's write layer rather than negotiated per leaf. A plan that asks a single leaf to prove something
 * about two repositories is therefore a plan with no dispatch that can satisfy it, and the honest place to say
 * so is plan validation — not the job, after the emperor has approved the plan.
 *
 * Measured 2026-11-26 on suite 20's first live run (`s20r1`, git `7110faf`). The third leaf was *"verify the
 * slice end to end across both repositories"* with a criterion quoting `npm test` in each root. It named no
 * repository, so it was leased into the service checkout, and the job answered `WORKER_INCOMPLETE_MUTATIONS`
 * with three boundary refusals on `../orders-client/package.json`. The plan had been approved, the slice's two
 * real leaves had already landed, and the work item blocked behind a triage it did not need.
 *
 * **Only a path counts.** A criterion that names another repository in prose — *"orders-service is not written
 * to by this leaf"*, a freeze, an explanation — is not evidence about that repository, and refusing it would
 * make every carefully worded plan unplannable. What counts is a claim about where a command ran or a file
 * lives, spelled as a path inside the other checkout.
 */
export function crossRepositoryLeafFinding(
  project: ProjectRecord,
  leaf: { id: string; title: string; repository?: string; criteria?: string[] },
): string | undefined {
  const evidence = (leaf.criteria ?? []).join("\n");
  if (!evidence.trim()) return undefined;

  const named = (project.repositories ?? []).filter((repository) => {
    const checkout = localCheckoutOf(repository);
    if (!checkout) return false;
    const trimmed = checkout.replace(/\/+$/, "");
    return evidence.includes(trimmed);
  });
  if (named.length < 2) return undefined;

  const own = resolveRepositoryReference(project, leaf.repository);
  const roles = named.map((repository) => repository.role ?? repository.url);
  const ownRole = own?.role ? ` — this leaf declares ${own.role}` : " — this leaf declares no repository";
  return (
    `The leaf "${leaf.title}" owes evidence from ${named.length} checkouts (${roles.join(", ")})${ownRole}, and ` +
    `no job can produce that: a job is leased into one repository's checkout and its writes outside it are ` +
    `refused, so this leaf would fail after approval rather than plan. Split it — one leaf per repository, each ` +
    `with its own repository named and its own check quoted from that root — and, when the change needs both ` +
    `sides proven together, let the plan state that as the milestone's closure condition rather than as one ` +
    `leaf's criteria.`
  );
}

/**
 * The refusal a leaf earns when its **freeze** names only files that live in a sibling checkout.
 *
 * One job writes to one checkout, and `frozen_paths` is enforced at that job's write boundary: a path in the list
 * is a path the job may not write. So a leaf whose freeze is the *other* repository's file list is a leaf that
 * cannot do its own work — and the failure looks, from every surface an operator reads, like a model that would
 * not make the edit.
 *
 * Measured 2026-11-26 on suite 20's third live run (`s20r3`), on a plan with two leaves, one per repository. The
 * two freezes came out **exchanged**:
 *
 * ```text
 * "Add currency to ORDER_RESPONSE contract in orders-service"
 *     frozen: package.json, package-lock.json, src/render.js, test/render.test.js      ← the client's files
 * "Assert client renders currency from the shared contract in orders-client"
 *     frozen: package.json, package-lock.json, src/contract.js, test/contract.test.js  ← the service's files
 * ```
 *
 * A plan that documents both sides writes each side's scoping sentence into one document, and the planner put the
 * client's list on the service leaf. Job `5f5467a9` then ran with both of its own target files frozen and answered
 * that the requested edit could not be made — an honest refusal of a plan the platform had just approved.
 *
 * **The test is the filesystem, not the prose.** A frozen path that exists in this leaf's checkout belongs to it,
 * whatever else the plan says; a path that exists in a sibling and not here is that sibling's. A path that exists
 * in neither is not judged: a plan may freeze a module it is about to add on both sides, and refusing that would
 * make forward-looking plans unplannable. Silence stays the safe direction.
 */
export function foreignFreezeFinding(
  project: ProjectRecord,
  leaf: { title: string; repository?: string; frozenPaths?: string[] },
): string | undefined {
  const frozen = (leaf.frozenPaths ?? []).map((path) => path.trim()).filter(Boolean);
  if (frozen.length === 0) return undefined;
  const repositories = project.repositories ?? [];
  if (repositories.length < 2) return undefined;

  const own = resolveRepositoryReference(project, leaf.repository);
  const ownCheckout = own ? localCheckoutOf(own) : undefined;
  const siblings = repositories
    .filter((repository) => repository.url !== own?.url)
    .map((repository) => ({ repository, checkout: localCheckoutOf(repository) }))
    .filter((entry): entry is { repository: (typeof repositories)[number]; checkout: string } =>
      entry.checkout !== undefined,
    );
  if (siblings.length === 0) return undefined;

  const resolvesIn = (checkout: string, path: string): boolean => {
    const absolute = path.startsWith("/") ? path : join(checkout, path);
    return existsSync(absolute);
  };

  const foreign = frozen.filter(
    (path) =>
      !(ownCheckout && resolvesIn(ownCheckout, path)) &&
      siblings.some((sibling) => resolvesIn(sibling.checkout, path)),
  );
  // **One is enough.** The plan that produced this refusal froze four paths, two of them the sibling's and two of
  // them names both checkouts share; requiring the whole freeze to be foreign would have let it through, and the
  // two foreign paths were exactly the two the plan's own image of the change had put on the wrong side.
  if (foreign.length === 0) return undefined;

  const where = siblings.map((sibling) => sibling.repository.role ?? sibling.repository.url).join(" and ");
  const mine = own?.role ? `this leaf declares ${own.role}` : "this leaf declares no repository";
  return (
    `The leaf "${leaf.title}" freezes ${foreign.length} path(s) — ${foreign.map((path) => `\`${path}\``).join(", ")} — ` +
    `and every one of them lives in ${where}, not in this leaf's own checkout (${mine}). A freeze is enforced at ` +
    `the job's write boundary, so this leaf would be dispatched unable to write anything it was asked to write: ` +
    `the file it forbids is the file it exists to change. Each leaf freezes the files *it* must not touch. State ` +
    `this leaf's own freezes, or say in its criteria which files it changes, and leave the other side's paths to ` +
    `the leaf that owns that checkout.`
  );
}

/**
 * The local checkouts of a project **other than the one this leaf works in**.
 *
 * A leaf states the isolation this platform rests on by naming its siblings — *"no file inside the orders-client
 * checkout was written"* — and a reading that asks *"is this tree to be left untouched"* without knowing which tree
 * is whose answers for the wrong side (`deliverable-requirements.ts`, suite 20 run `s20r6`). The caller that holds
 * the project record is the one that can say which paths are somebody else's.
 */
export function foreignCheckoutPaths(
  project: { repositories?: RepositoryReference[] } | undefined,
  ownRepositoryUrl: string | undefined,
): string[] {
  const repositories = project?.repositories ?? [];
  const own = ownRepositoryUrl ? resolveRepositoryReference({ repositories } as ProjectRecord, ownRepositoryUrl) : undefined;
  return repositories
    .filter((repository) => (own ? repository.url !== own.url : true))
    .map((repository) => localCheckoutOf(repository))
    .filter((path): path is string => Boolean(path));
}

/** The files a checkout holds at its top level, for a caller that wants to price a change. Read, not guessed. */
export function checkoutTopLevel(checkout: string): string[] {
  try {
    return readdirSync(checkout);
  } catch {
    return [];
  }
}
