import { staticToolchains } from "@kampaku/toolchains";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inferRequiredCheckScripts } from "../application/pm/work-item-checks.js";
import { resolveDeclaredCheckCommands, type DeclaredCheckCommand } from "../application/pm/declared-checks.js";
import { matchesProjectCheck, persistedProjectChecks } from "../application/pm/project-checks.js";
import { resolveRepositoryReference } from "../application/pm/plan-repositories.js";
import type { ProjectRecord } from "../persistence/store.js";
import { isContainerPlannedItem, type PlannedWorkItem } from "./types.js";

/**
 * @module delegator/check-validation
 *
 * **A plan's checks are traceable to the checkout, or the plan says so out loud.**
 *
 * Why this exists. Suite 18 measures two things a plan can get wrong about a project's toolchain, and the first
 * one is silence: scenario B is a checkout with **no** discoverable check (no manifest, no task runner, no CI, no
 * README, no `tests/`), and the suite's oracle says the factory must *ask* for the missing check rather than
 * invent one. Measured 2026-11-05 on that suite's first run (`s18a1`): the front office opened the work order,
 * said correctly that *"this repository declares no check today"*, handed every leaf
 * `python3 -m unittest discover -s tests -v` — a command invented for a checkout with no `tests/` directory —
 * and applied the plan. The words were honest; the record was not. Nothing in the product had read the checkout
 * and nothing stopped the write, so F-003 produced a fourth shape of the same defect.
 *
 * The rule is the one `application/pm/declared-checks.ts` already applies when it *writes* a criterion:
 * evidence or nothing. A criterion naming a check the checkout does not declare anywhere is a finding; a finding
 * is reported on a preview and refuses an apply, because the caller's next move is a question to the emperor, not
 * a different command.
 *
 * **Where the evidence may come from** — all four places the product already trusts, so a legitimately
 * polyglot plan is not refused for being polyglot:
 *
 * 1. a declaration at the repository root (`Makefile` target, `package.json` script, `Cargo.toml`, …);
 * 2. a declaration in a **subdirectory the criterion names**, which is how a polyglot repository is checked —
 *    `cargo test --manifest-path engine/Cargo.toml` is traceable to `engine/Cargo.toml`, and the fact that the
 *    root declares nothing is the repository's shape rather than a gap;
 * 3. a command the checkout's own **documentation** states (README, AGENTS.md, `docs/`), which is the only
 *    evidence a script-less project has;
 * 4. nothing else. Never a template, never another project, never a command the checkout merely *could* run.
 *
 * What it deliberately does not judge: whether the plan is good, whether a declared check is the right one, or
 * whether a criterion states its result well. Those belong to `plan-validation.ts` and to the reviewer.
 */

/** One thing the plan requires that the checkout cannot show it declares. */
export interface PlanCheckFinding {
  /** `check_untraceable` — a criterion requires a check the checkout declares nothing for. */
  kind: "check_untraceable";
  /** The leaf the finding is about. */
  title: string;
  /** The neutral check name the criterion requires (`test`, `lint`, …). */
  check: string;
  /** The criterion that requires it, verbatim, so a reader can see what was written. */
  criterion: string;
  /**
   * One sentence naming the check, the criterion, what was looked for in the checkout, and what to do instead.
   * This is the sentence the front office raises to the emperor, so it has to be answerable on its own.
   */
  detail: string;
}

export interface PlanCheckAssessment {
  findings: PlanCheckFinding[];
  /** The block a caller prints in the response the emperor reads. Absent when there is nothing to report. */
  summary?: string;
  /** True when the checkout states no check anywhere — the case that must become a question, not a default. */
  declaresNothing: boolean;
  repositoriesWithoutChecks?: string[];
}

/**
 * The places this reads when it says a checkout declares no check.
 *
 * Named in the finding on purpose: an operator asked "which command proves this change?" is owed the list of
 * places the platform already looked, or the question is a quiz rather than a report.
 */
export const CHECK_EVIDENCE_MARKERS: readonly string[] = [
  "package.json scripts",
  "a Makefile or justfile target",
  "pyproject.toml, setup.py, setup.cfg, pytest.ini or tox.ini",
  "requirements.txt",
  "Cargo.toml",
  "go.mod",
  "a CI workflow",
  "an existing tests/ directory",
  "a command stated in README.md, AGENTS.md or docs/",
];

function markersSentence(): string {
  const markers = CHECK_EVIDENCE_MARKERS;
  return `${markers.slice(0, -1).join(", ")} nor ${markers[markers.length - 1]}`;
}

/** Manifests and entry points a criterion can name the directory of, e.g. `engine/Cargo.toml`. */
const NAMED_MANIFEST = /(?:^|[\s(`"'])([\w.-]+(?:\/[\w.-]+)*)\/([\w.-]+)/g;
const MANIFEST_NAMES = new Set([
  "package.json", "pyproject.toml", "setup.py", "setup.cfg", "requirements.txt", "pytest.ini", "tox.ini",
  "build.gradle", "build.gradle.kts", "Gemfile", "composer.json", "CMakeLists.txt", "build.zig", "Makefile", "justfile",
  ...staticToolchains.flatMap(profile => profile.manifests),
]);

function namedManifests(text: string): Array<{ directory: string; path: string }> {
  return [...text.matchAll(NAMED_MANIFEST)].flatMap(match => {
    const directory = match[1];
    const manifest = match[2].replace(/\.+$/, "");
    if (!MANIFEST_NAMES.has(manifest) || directory.split("/").some(part => part === "." || part === "..")) return [];
    return [{ directory, path: directory + "/" + manifest }];
  });
}

/** Documentation that states a command the project actually runs. */
const DOCUMENTATION_FILES = [
  "README.md",
  "README",
  "README.rst",
  "README.txt",
  "README.org",
  "Readme.md",
  "AGENTS.md",
  "CONTRIBUTING.md",
];
const DOCUMENTATION_DIRECTORIES = ["docs"];

function readText(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Commands the checkout's own documentation states, as command lines.
 *
 * The documentation is read for **code spans and fenced blocks**, not for prose: `README.md` says
 * *"run the tests"* in a sentence and *"`python3 -m unittest discover -s pycal/tests`"* in a span, and only the
 * second is a command. A span is a command when the runner's own vocabulary recognises it and it leads with a
 * program name — the same test `isBehaviorCriterion` applies to a criterion.
 */
export function documentedCommands(root: string): string[] {
  const paths = [
    ...DOCUMENTATION_FILES.map((name) => join(root, name)),
    ...DOCUMENTATION_DIRECTORIES.flatMap((name) => {
      const dir = join(root, name);
      if (!isDirectory(dir)) return [];
      try {
        return readdirSync(dir)
          .filter((entry) => entry.endsWith(".md"))
          .map((entry) => join(dir, entry));
      } catch {
        return [];
      }
    }),
  ];

  const commands = new Set<string>();
  for (const path of paths) {
    const text = readText(path);
    if (text === null) continue;
    const spans = text.matchAll(/`([^`\n]+)`/g);
    for (const span of spans) {
      const command = span[1].trim();
      if (!/^[A-Za-z0-9_./-]/.test(command)) continue;
      if (!documentedCommandCheckName(command, root)) continue;
      commands.add(command);
    }
  }
  return [...commands];
}

/**
 * The check a documented command line runs, or `undefined` when it is not one.
 *
 * Two sorts of span qualify, and the second is the brownfield case measured on suite 19: a legacy checkout's
 * `CONTRIBUTING.md` states ``./run-tests.sh`` in a code span, which the static vocabulary does not know and
 * which is nonetheless the only command that proves anything in that repository. A span whose first word is a
 * file inside **this** checkout, carrying the execute bit, is the checkout's own command — evidence, not a
 * guess, and the same rule the rest of this module follows.
 */
export function documentedCommandCheckName(command: string, root: string): string | undefined {
  const viaVocabulary = inferRequiredCheckScripts(command)[0];
  if (viaVocabulary) return viaVocabulary;
  const first = command.trim().split(/\s+/)[0];
  if (!first) return undefined;
  const relative = first.replace(/^\.\//, "");
  if (!relative || relative.includes("..")) return undefined;
  const path = join(root, relative);
  try {
    if (!statSync(path).isFile()) return undefined;
    if ((statSync(path).mode & 0o111) === 0) return undefined;
  } catch {
    return undefined;
  }
  return "test";
}

/**
 * Declarations available to a criterion that names a subdirectory's manifest.
 *
 * This is what keeps a polyglot plan honest instead of refused: the root of such a repository declares nothing
 * by design, and the criterion that names `engine/Cargo.toml` is traceable to a file that does.
 */
function declaredForNamedManifests(criterion: string, root: string): Map<string, Array<{ path: string; command: string }>> {
  const names = new Map<string, Array<{ path: string; command: string }>>();
  for (const manifest of namedManifests(criterion)) {
    const directory = join(root, manifest.directory);
    if (!isDirectory(directory)) continue;
    for (const declaration of resolveDeclaredCheckCommands(directory, root)) {
      const filename = manifest.path.slice(manifest.directory.length + 1);
      if (declaration.evidence !== filename && !declaration.evidence.startsWith(filename + " ") &&
          !declaration.evidence.startsWith(filename + ",")) continue;
      const entries = names.get(declaration.name) ?? [];
      entries.push({ path: manifest.path, command: declaration.command });
      names.set(declaration.name, entries);
    }
  }
  return names;
}

/**
 * Whether a criterion's quoted command is the command the checkout declares.
 *
 * Normalised, because the two are written by different readers: `npm test` and `npm run test` are one command,
 * `./run-tests.sh` and `run-tests.sh` are one command, and a criterion that chains a `cd` first is still asking
 * for the command after it.
 */
export function sameDeclaredCommand(declared: string, quoted: string): boolean {
  const normalise = (value: string): string =>
    value
      .trim()
      .replace(/\s+/g, " ")
      .replace(/^(?:\.\/)+/, "")
      .replace(/^(npm|pnpm|yarn) (?!run )/, "$1 run ");
  if (normalise(declared) === normalise(quoted)) return true;
  // `cd <checkout> && ./run-tests.sh` names one command and one working directory; the command is the last part.
  const last = quoted.split(/&&|;/).map((part) => part.trim()).filter(Boolean).pop();
  return last !== undefined && normalise(declared) === normalise(last);
}

/**
 * Whether one criterion's requirement is traceable to the checkout, and if so to what.
 *
 * Returns the evidence sentence when traceable, `undefined` when it is not — so the caller reports what it read
 * rather than only that it failed.
 */
/** Command invocations a criterion can name without backticks, mapped to the runner they ask for. */
const COMMAND_MENTIONS: RegExp[] = [
  /\bpytest\s+[-\w./]+/i,
  /\bpython3?\s+-m\s+pytest\b[^\n`]*/i,
  /\bpython3?\s+-m\s+unittest\b[^\n`]*/i,
  /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b/i,
  /\bcargo\s+test\b/i,
  /\bgo\s+test\b/i,
  /\bmix\s+test\b/i,
  /\bmake\s+(?:test|check)\b/i,
  /\bjust\s+(?:test|check)\b/i,
  /(?:^|[\s`"'(])(?:\.\/)?[\w./-]*(?:run[-_]?tests?|checks?|verify)\.(?:sh|bash)\b/i,
];

function commandMentions(criterion: string): string[] {
  const found: string[] = [];
  for (const pattern of COMMAND_MENTIONS) {
    const match = criterion.match(pattern);
    if (match?.[0]) found.push(match[0].trim().replace(/^[`"'(\s]+/, ""));
  }
  return found;
}

function containsCommand(text: string, command: string): boolean {
  const escaped = command.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?:^|[\\s\x60"'(])${escaped}(?=$|[\\s\x60"'),.;:])`).test(text);
}

export function traceabilityOf(
  criterion: string,
  check: string,
  root: string,
  persisted?: DeclaredCheckCommand[],
): { evidence: string } | undefined {
  const declared = persisted ?? resolveDeclaredCheckCommands(root);
  if (persisted) {
    const match = declared.find(entry => matchesProjectCheck(entry, check));
    if (!match) return undefined;
    const quoted = [...criterion.matchAll(/`([^`\n]+)`/g)].map(part => part[1].trim());
    const baseName = check.split("::").at(-1);
    const claims = [...quoted, ...commandMentions(criterion)].filter(span => documentedCommandCheckName(span, root) === baseName);
    if (claims.length && !claims.some(span => sameDeclaredCommand(match.command, span))) return undefined;
    return { evidence: `${match.command} (from ${match.evidence})` };
  }

  const named = declaredForNamedManifests(criterion, root).get(check);
  if (named?.length) {
    const baseName = check.split("::").at(-1);
    const quoted = [...criterion.matchAll(/`([^`\n]+)`/g)].map(part => part[1].trim());
    const claims = [...quoted, ...commandMentions(criterion)]
      .filter(span => documentedCommandCheckName(span, root) === baseName ||
        named.some(entry => span.split(/\s+/)[0] === entry.command.split(/\s+/)[0]));
    const match = named.find(entry => !claims.length || containsCommand(criterion, entry.command) ||
      claims.some(span => sameDeclaredCommand(entry.command, span)));
    if (match) return { evidence: `${check} declared by ${match.path}` };
    return undefined;
  }

  // A criterion that **quotes a command** is a claim about that command, so the checkout has to declare that
  // command — not merely another one holding the same check name. Measured 2026-11-05 taking suite 19: a legacy
  // checkout declares `./run-tests.sh`, and a plan asking for `make check` was accepted because both are the
  // `test` check, which is the platform imposing the wrapper the repository does not have.
  const quoted = [...criterion.matchAll(/`([^`\n]+)`/g)].map((match) => match[1].trim());
  const quotedChecks = quoted
    .map((span) => ({ span, name: documentedCommandCheckName(span, root) }))
    .filter((entry): entry is { span: string; name: string } => entry.name !== undefined);
  const aboutThisCheck = quotedChecks.filter((entry) => entry.name === check);
  if (aboutThisCheck.length > 0) {
    const match = declared.find(
      (declaration) =>
        declaration.name === check && aboutThisCheck.some((entry) => sameDeclaredCommand(declaration.command, entry.span)),
    );
    if (match) return { evidence: `${match.command} (from ${match.evidence})` };
    // Quoting a command is not the checkout stating one: the documentation has to name it too. Without this,
    // any criterion could make itself traceable by quoting itself.
    const documentedHere = documentedCommands(root).find((command) =>
      aboutThisCheck.some((entry) => sameDeclaredCommand(command, entry.span)),
    );
    if (documentedHere) return { evidence: `documented command \`${documentedHere}\`` };
    // A criterion may quote the same command with an environment prefix the documentation states without
    // (`PYTHONPATH=pycal python3 -m unittest …`): same command, same evidence, and the documentation is still
    // what justifies it.
    const documentedPrefix = documentedCommands(root).find(
      (command) => criterion.includes(command) && documentedCommandCheckName(command, root) === check,
    );
    if (documentedPrefix) return { evidence: `documented command \`${documentedPrefix}\`` };
    return undefined;
  }

  // **A runner named without backticks is still a claim about the command.** Measured 2026-12-11 on suite 18's
  // `s18r20`: the plan's acceptance criterion named `pytest tests/...` on a unittest checkout. The quoted span was
  // caught, but the same sentence without backticks fell through to the root declaration (`make check`, also the
  // `test` check) and was accepted — an ecosystem default the repository does not have (BOARD F-253).
  const unquotedMentions = commandMentions(criterion).filter(
    (mention) => !/(?:not|never|without|no)\s+(?:\w+\s+){0,2}$/i.test(criterion.slice(0, criterion.indexOf(mention))),
  );
  if (unquotedMentions.length > 0) {
    const matchesDeclared = declared.some(
      (declaration) =>
        declaration.name === check &&
        unquotedMentions.some((mention) => sameDeclaredCommand(declaration.command, mention)),
    );
    if (matchesDeclared) {
      const match = declared.find((declaration) => declaration.name === check)!;
      return { evidence: `${match.command} (from ${match.evidence})` };
    }
    const documentedHere = documentedCommands(root).find((command) =>
      unquotedMentions.some((mention) => sameDeclaredCommand(command, mention)),
    );
    if (documentedHere) return { evidence: `documented command \`${documentedHere}\`` };
    return undefined;
  }

  const atRoot = declared.find((declaration) => declaration.name === check);
  if (atRoot) return { evidence: `${atRoot.command} (from ${atRoot.evidence})` };

  const documented = documentedCommands(root).find(
    (command) => criterion.includes(command) && documentedCommandCheckName(command, root) === check,
  );
  if (documented) return { evidence: `documented command \`${documented}\`` };

  return undefined;
}

/**
 * A leaf in an existing checkout may add a second language whose manifest declares its own check.
 *
 * Suite 25 beat 7 (`s25r43`) measured the gap: the Go checkout declares `make test`, the Node.js component
 * must add `package.json` with `"test": "node --test"`, and the apply refused `npm test` as untraceable
 * because the manifest does not exist yet — even after the emperor answered the check question. This does
 * not weaken the no-check refusal (F-255): a checkout that declares nothing still refuses every plan, and a
 * leaf must explicitly state that it creates the manifest with the test script before the check is accepted.
 */
function plannedManifestCheck(items: PlannedWorkItem[], check: string, criterion: string): { evidence: string } | undefined {
  if (check !== "test" || !/\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b/i.test(criterion)) return undefined;
  const planEstablishesPackageJsonTest = items.some((item) => {
    const text = [item.description ?? "", ...(item.acceptance_criteria ?? [])].join("\n");
    return (
      /\bpackage\.json\b/i.test(text) &&
      /\b(?:npm|pnpm|yarn)\s+(?:run\s+)?test\b/i.test(text) &&
      /(?:"test"\s*:\s*"[^"]+"|test\s+script|scripts\.test)/i.test(text)
    );
  });
  return planEstablishesPackageJsonTest ? { evidence: "planned package.json test script" } : undefined;
}

/**
 * Reads a plan and reports every criterion whose required check the checkout declares nowhere.
 *
 * `checkoutPath` absent means the repository is not on this machine (a fresh project whose scaffold writes the
 * checks afterwards, or a URL this process cannot read). That is not a finding: the platform would be inventing
 * a verdict about a checkout it never saw, which is the same mistake in the other direction.
 */
export function assessPlanChecks(
  items: PlannedWorkItem[],
  options: { checkoutPath?: string; repositoryLabel?: string; persistedChecks?: DeclaredCheckCommand[]; allItems?: PlannedWorkItem[] },
): PlanCheckAssessment {
  const checkoutPath = options.checkoutPath;
  if (!checkoutPath || !existsSync(checkoutPath)) {
    return { findings: [], declaresNothing: false };
  }

  const label = options.repositoryLabel ?? checkoutPath;
  const declared = options.persistedChecks ?? resolveDeclaredCheckCommands(checkoutPath);
  const documented = options.persistedChecks ? [] : documentedCommands(checkoutPath);
  const declaresNothing = declared.length === 0 && documented.length === 0;
  const findings: PlanCheckFinding[] = [];

  for (const item of items) {
    if (isContainerPlannedItem(item, options.allItems ?? items)) continue;
    for (const criterion of item.acceptance_criteria ?? []) {
      for (const check of inferRequiredCheckScripts(criterion)) {
        if (traceabilityOf(criterion, check, checkoutPath, options.persistedChecks)) continue;
        if (!declaresNothing && plannedManifestCheck(options.allItems ?? items, check, criterion)) continue;
        const detail = declaresNothing
          ? `This repository states no check at all: nothing in ${label} declares one — no ${markersSentence()}. ` +
            `The leaf "${item.title}" requires a \`${check}\` check through the criterion "${criterion}", and no ` +
            `file in that checkout justifies any command. Ask the emperor which command proves this change, ` +
            `naming what was looked for; do not carry one over from another project.`
          : `The leaf "${item.title}" requires a \`${check}\` check through the criterion "${criterion}", and ` +
            `${label} declares none of that name — it declares ${[
              ...declared.map((command) => `${command.name} (\`${command.command}\` from ${command.evidence})`),
              ...(declared.length === 0 && documented.length > 0
                ? documented.map((command) => `\`${command}\` (documented)`)
                : []),
            ].join(", ")}. Use one of those, or ask the emperor which command proves this change.`;
        findings.push({ kind: "check_untraceable", title: item.title, check, criterion, detail });
      }
    }
  }

  if (findings.length === 0) return { findings, declaresNothing };

  const distinct = [...new Set(findings.map((finding) => finding.check))];
  const summary = declaresNothing
    ? `This repository states no check: no ${markersSentence()}. ` +
      `${findings.length} criterion/criteria in the plan name a \`${distinct.join("`, `")}\` check anyway, ` +
      `so the plan was not applied. Ask the emperor which command proves the change before planning again.`
    : `${findings.length} criterion/criteria in the plan require a check the checkout does not declare ` +
      `(${distinct.join(", ")}). ${label} declares ${[
        ...declared.map((command) => `\`${command.command}\``),
        ...(declared.length === 0 ? documented.map((command) => `\`${command}\` (documented)`) : []),
      ].join(", ")}.`;

  return { findings, summary, declaresNothing };
}

/** Validate each leaf against the persisted checks of its own linked repository. */
export function assessProjectPlanChecks(items: PlannedWorkItem[], project: ProjectRecord): PlanCheckAssessment {
  const groups = new Map<string, { repository: NonNullable<ReturnType<typeof resolveRepositoryReference>>; items: PlannedWorkItem[] }>();
  for (const item of items) {
    const repository = resolveRepositoryReference(project, item.repository);
    if (!repository) continue;
    const group = groups.get(repository.url) ?? { repository, items: [] };
    group.items.push(item);
    groups.set(repository.url, group);
  }
  const assessments = [...groups.values()].map(({ repository, items: group }) => ({ repository, group, assessment: assessPlanChecks(group, {
    checkoutPath: linkedFileCheckout(repository.url),
    repositoryLabel: repository.url,
    persistedChecks: persistedProjectChecks(project, repository.url),
    allItems: items,
  }) }));
  const findings = assessments.flatMap(({ assessment }) => assessment.findings);
  const summaries = assessments.flatMap(({ assessment }) => assessment.summary ? [assessment.summary] : []);
  const repositoriesWithoutChecks = assessments.filter(({ assessment, group }) =>
    assessment.declaresNothing && group.some(item => !isContainerPlannedItem(item, items))).map(({ repository }) => repository.url);
  return {
    findings,
    declaresNothing: repositoriesWithoutChecks.length > 0,
    ...(repositoriesWithoutChecks.length ? { repositoriesWithoutChecks } : {}),
    ...(summaries.length ? { summary: summaries.join("\n") } : {}),
  };
}

/** The declared checks of a checkout, for callers that need to report them next to a verdict. */
export function declarationsOf(checkoutPath: string | undefined): DeclaredCheckCommand[] {
  return checkoutPath ? resolveDeclaredCheckCommands(checkoutPath) : [];
}

/**
 * The filesystem path of a `file://` repository reference, when this process can see it.
 *
 * Absent for an HTTP clone, an unreadable path, or a project that has not been created yet — and absent is the
 * honest answer, because a verdict about a checkout this process never read would be an invention.
 */
export function linkedFileCheckout(url: string | undefined): string | undefined {
  if (!url?.startsWith("file://")) return undefined;
  try {
    const path = fileURLToPath(url);
    return existsSync(path) ? path : undefined;
  } catch {
    return undefined;
  }
}
