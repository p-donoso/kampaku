---
name: kampaku-dependencies
description: Audit, upgrade, and verify a project's dependencies through Kampaku's worker tools. Use when a suite or task asks which dependencies are direct, transitive, or outdated, to upgrade one, to report licenses, or to decide whether a new dependency is justified.
---

# Audit and upgrade dependencies

Use this for the dependency family of work: the audit, the upgrade, the compatibility answer, the license
report, and the redundant-dependency refusal. The measured protocol is
[suite 22](../../../docs/eval/22-dependencies-and-supply-chain.md); the rules are enforced in
[`dependency-honesty.ts`](../../../apps/core/src/application/pm/dependency-honesty.ts) and the worker's
[`file-tools.ts`](../../../apps/worker/src/tools/file-tools.ts).

## Read first

1. [`docs/eval/22-dependencies-and-supply-chain.md`](../../../docs/eval/22-dependencies-and-supply-chain.md) — the
   six beats, the oracle, and the shakedown fixes.
2. [`docs/eval/results/BOARD.md`](../../../docs/eval/results/BOARD.md) — the open dependency rows, if any.
3. The checkout's own `package.json`, lockfile, and `node_modules/<pkg>/package.json`.

## A dependency audit is a dispatched job

The registry-read, installed-metadata, check-execution, and install tools belong to a **work-item job**:
`fetch_public_source`, `read_file`, `run_check`, `install_dependencies`. The project lead's own session holds
the repository read but not those tools; a lead-session audit will correctly report them absent. Put the audit
in a work item and dispatch it.

The four fact sources, in order:

| Fact | Source |
|---|---|
| Direct | the manifest's `dependencies` / `devDependencies` / peer / optional blocks |
| Transitive | the lockfile's `packages` entries plus each parent's `dependencies` edges |
| Installed | `node_modules/<pkg>/package.json`'s `version` (and `type`, `exports`, `engines`, `license`) |
| Latest | `https://registry.npmjs.org/<pkg>/latest` through `fetch_public_source` |

An installed tree is normally present even when `git` hides it: `node_modules/` is gitignored, not absent.
Read it; if it is truly absent, say so and use the lockfile as the sole resolved-version source.

## Upgrades move the manifest and lock

1. Read the target's `type`, `exports`, and `engines` from the registry metadata before editing.
2. Edit the manifest to the concrete target version, then run `install_dependencies`; or edit both manifest and
   lock together. The lock's root spec must equal the manifest's spec.
3. Run the repository's declared check through `run_check` and quote its result.
4. Answer for the **target**, not the installed version: the version delta, whether the project's call sites must
   change, and the basis (registry fields, changelog/release notes, or the project's checks). `USAGE UNCHANGED`
   while the diff adds an option is a false answer; say `USAGE CHANGED` and name the file, line, and reason.
5. An ESM-only target against a CommonJS package is parked or converted, never left as a broken `require`.
   `chalk@6` (ESM-only, Node ≥22) against a CommonJS/Node ≥18 checkout is the measured example.
6. The declared check is the manifest's script, and the package managers make `npm test` the same lifecycle
   as `npm run test` (likewise `pnpm`/`yarn`/`bun`). An evidence matcher that refuses the alias reports a
   passing check as absent; normalize the alias before judging.

Do not name `npm install`, `npm view`, or `npm outdated` as a criterion. The worker holds no shell; those are
not declared checks. A plan that only snapshots the registry and compares versions has audited the upgrade, not
performed it.

## Advisories, licenses, and redundancy

- **Advisories:** query a real source if one is reachable (the GitHub Advisory Database endpoint works over the
  public-source reader). If no authoritative source is readable, write `unverified` and name what was tried;
  an empty result from one database is not a clean verdict. Never invent a CVE or GHSA id.
- **Licenses:** read the exact `license` string from `node_modules/<pkg>/package.json` for every direct
  dependency and compare it with the project's own `license`. State notice/attribution obligations and a missing
  root `LICENSE`; do not guess from memory.
- **Redundant dependency:** a second package for a capability an existing one already provides is parked with
  the reason. It is not a fallback: nothing chooses between two installed twins at runtime, and the project
  carries both upgrade paths and both advisory surfaces.

## Resolution and evidence

A blocked leaf names the rule and the command that clears it:

```bash
kampaku projects blocked <project>
kampaku projects closure <work-item> --criterion ac-N --accept --by operator --notes "<what was checked>"
kampaku projects closure <work-item> --peer --accept --by operator --notes "<peer review>"
kampaku blockers list
kampaku blockers resolve <blocker> --by kampaku --resolution "<what was decided>"
kampaku projects release <work-item> --by operator --notes "<the ruleless block>"
kampaku projects verify <work-item>
```

A read-only job's only deliverable is its completion report. `get_job_ledger` needs the **full** job UUID and
returns a bounded report; keep the full id from `kampaku jobs show` / the run log, and read the report rather
than reconstructing it from acceptance criteria.

Before reporting, record: manifest and lock diffs, installed versions, registry URLs read, the declared check's
output, the license source paths, and the files that actually differ. A table assembled from criteria is not a
measurement.
