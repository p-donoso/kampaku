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

## Eval locks

Suite promises are locked in `apps/core/tests/eval/`. When you change behavior a suite measures, update its
**Automated tests** table, run `npm run test:eval`, and re-run the cited tests for earlier green suites in the
same change window. Never weaken an earlier suite's lock to make a later one pass. See
[`docs/eval/README.md`](../../../docs/eval/README.md) and the [evals skill](../kampaku-evals/SKILL.md).

## Before a pull request

Run `npm test`, `npm run typecheck`, `npm run check:docs`, and `npm run contracts:check` (or the subset the
change actually touches, and say which). A green targeted test is not a green matrix. Do not delete, skip, or
loosen an assertion to get a merge.
