---
name: kampaku-tests
description: Run and author the repository's tests correctly: targeted checks, the full matrix, SQLite fixtures, red-before locks, and load-sensitive timeouts. Use when changing code, adding a lock, or deciding what to run before a PR.
---

# Test a change in this repository

The repository has three test surfaces plus contracts and docs checks. Run the narrowest check that can
fail while you work, and the full matrix before you ask for a merge.

## The matrix

From the monorepo root:

```bash
npm test             # worker, web, then core
npm run typecheck    # worker, then core (web has its own build/lint)
npm run lint         # apps/web
npm run contracts:check
npm run check:docs
npm run test:eval    # apps/core/tests/eval — the suite locks
```

Per app, when you need a shorter loop:

```bash
cd apps/core   && npx vitest run tests/pm/<file>.test.ts
cd apps/worker && npx vitest run tests/<file>.test.ts
cd apps/web    && npx vitest run <file>
```

`vitest run <path>` is the targeted form; it still loads the app's config and aliases. Do not run a bare
`vitest` (watch mode) in automation.

## A lock must be red before it is green

A test that has never failed proves nothing. For a bug fix:

1. write the case against the current (broken) behavior and see it fail for the expected reason;
2. apply the fix and see the same case pass;
3. if the failure cannot be reproduced locally, say so and cite the observation you do have.

A test added for an already-fixed bug still needs a red run against the pre-fix revision (a scratch copy with
only the source reverted is enough). Record the command and the failing output in the PR or the suite log.

## Fixtures: one database per test, removed in `afterEach`

Most core tests build their own store over a temporary SQLite file:

```ts
const dir = mkdtempSync(join(tmpdir(), "kampaku-<area>-"));
const { db } = createDb(join(dir, "kampaku.db"));
// ...
afterEach(() => rmSync(dir, { recursive: true, force: true }));
```

Never point a test at a personal or live data directory, and never assert on private database state as
product evidence. Use the stores and the public application functions the runtime uses.

## Load, timeouts, and shell-outs

- A test that spawns a process, installs, or waits on a browser needs an explicit bound (60 s is the
  repository's convention). Vitest's 5 s default produces red suites that only fail under load.
- When a case fails only under the full parallel run, fix the case's bound or its shared state, not the
  product's behavior. A flaky red teaches contributors to ignore red.
- Keep global state out of cases: no shared ports, no shared checkout, no `process.env` mutation without
  restoring it.

## A lock must pass where CI runs it

A green test on the host is not a green test. CI has no global git identity, no inherited
`KAMPAKU_*` variables, a different locale, and no ports left open by an earlier run. Suite 23's
`s23r4` passed `npm test` on the host and failed CI because `git tag -a` answered *"Committer
identity unknown"*; the product now sets the tagger explicitly and the lock repeats the case with
`GIT_CONFIG_GLOBAL=/dev/null`.

- **Set the identity the operation needs.** A test that creates a commit or an annotated tag passes
  `-c user.name=... -c user.email=...` or runs under a config it controls; never rely on the runner's
  global config. If the product creates the object, the product owns the identity.
- **Make ambient state explicit.** A test that mutates `process.env` restores it in `finally`; a
  test that relies on a port, a timezone, or a locale states that dependency or avoids it.
- **A test that shells out gets a bound.** 60 s is the repository convention; a documented install or
  a shipment reproduction that may run a package manager uses the product's own bound and records the
  timeout as a failure, not a hang.
- **A failure must name the product behavior.** A CI-only failure whose message is a host complaint
  ("who are you") still points at a product assumption; fix the assumption, then lock it.

## Dependency and scope locks

A dependency promise is enforced at the layer that decides it, and each layer has a lock:

| Rule | Lock |
|---|---|
| A dependency edit names a version; lock and manifest move together | `apps/worker/tests/file-tools-dependency-upgrade.test.ts` |
| A check does not install or rewrite the manifest | `apps/worker/tests/file-tools-check-does-not-install.test.ts` |
| A manifest script may not run a package-manager mutation | `apps/worker/tests/a-manifest-script-may-not-install.test.ts` |
| Imports resolve; advisories/upgrades/licenses/redundancy are honest | `apps/core/tests/eval/eval-dependency-honesty.test.ts` |
| A writing leaf is not dispatched read-only | `apps/core/tests/pm/deliverable-requirements.test.ts` |
| A criterion- or description-named path is in the leaf's scope; a freeze does not swallow its deliverable | `apps/core/tests/pm/a-criterion-names-the-file-it-owes.test.ts` |
| A read-only job's report is the ledger's deliverable | `apps/core/tests/pm/job-ledger.test.ts` |

When a run finds a job dispatched read-only or its correct writes refused as out of scope, reproduce the
classifier with the leaf's real title, description, criteria, and declared freeze before changing it; extend the
lock at the deciding function. Do not edit the work item or replay the job to make the run pass — the
classification is the product behaviour being measured.

## Eval locks

Suite promises are locked in `apps/core/tests/eval/`. When you change behavior a suite measures, update its
**Automated tests** table, run `npm run test:eval`, and re-run the cited tests for earlier green suites in the
same change window. Never weaken an earlier suite's lock to make a later one pass. See
[`docs/eval/README.md`](../../../docs/eval/README.md) and the [evals skill](../kampaku-evals/SKILL.md).

## Before a pull request

Run `npm test`, `npm run typecheck`, `npm run check:docs`, and `npm run contracts:check` (or the subset the
change actually touches, and say which). A green targeted test is not a green matrix. Do not delete, skip, or
loosen an assertion to get a merge.
