# Project context

The project record owns a bounded, durable view of a software work order. The
[roadmap specification](../roadmap/06-project-context.md) defines its scope.
Repository source and detailed documentation remain in the linked repositories.
Shared operational knowledge belongs in the wiki and private memory remains
with its agent.

## Facts and provenance

The versioned `projectContext` snapshot is stored with the project and travels
with portable project snapshots. Identity, lifecycle, owner and repository links
come from the project record. Operator declarations cover objectives, scope,
constraints, delivery, risks and decisions. Repository discovery records local
access, checkout path, current branch and revision, documentation, languages,
toolchains and declared checks. A repository ID survives a portable relocation.

Each fact carries a state, value, sources, observation time and verification time.
`unknown` has a null value. `declared` records an operator or project statement.
`discovered` records a repository observation. `verified` records an actual
inspection or execution result. A verified check result can be a failure.
`stale` retains the earlier value and state for inspection while requiring fresh
discovery. No remote repository is fetched during discovery.

Discovery scans at most 150 directories through depth three, excluding dependency
and generated directories. It reads recognized manifests, executable check scripts
and language file names. A Node script is offered only when a package manager is
declared or identified by a lockfile. Unsupported or inaccessible facts remain
unknown. The snapshot expires after 24 hours and is also invalidated by changes to
its observed files, checkout revision or branch. Planning and dispatch refresh
stale snapshots. A changed planning snapshot invalidates an approved preview.

## Access

`GET /api/v1/projects/:idOrSlug/context` returns the current snapshot.
`POST /api/v1/projects/:idOrSlug/context/refresh` rediscovers local evidence.
`PATCH /api/v1/projects/:idOrSlug/context` updates declarations. Each field is
a list of up to 30 nonempty strings of at most 1,000 characters. Omitted fields
are preserved and an empty list clears a declaration. Unknown fields are refused.

```json
{
  "constraints": ["No network access in tests"],
  "risks": ["The legacy parser has no coverage"],
  "shipmentDefinition": ["The documented check passes from a clean clone"]
}
```

The CLI provides `projects context <slug>`, `projects refresh-context <slug>`
and `projects set-context <slug> --file <path>`. The project summary and
`projects show` display the snapshot. The project detail tool returns the
planning projection.

## Decision boundaries

Planning sees scope, objectives, constraints, risks and decisions. Execution sees
the selected repository and execution-relevant fields. Shipment sees delivery
requirements and records the checks actually run in the clean clone. Source
references and states accompany the facts. A preview records its planning
projection and fingerprint so a later application can reject changed context.
These facts do not grant permissions or replace approval, filesystem or
verification gates.

The [context locks](../../apps/core/tests/application/project-context.test.ts)
and [decision locks](../../apps/core/tests/eval/eval-project-context.test.ts)
cover greenfield, brownfield, polyglot, multi-repository, stale and relocated
contexts.

## Package checks

The persisted check list records each command's repository-relative directory and
source. Planning reads this snapshot after refreshing stale evidence. A leaf with
an owned path can select the nearest package's check. A scoped check is named
`package/path::test` (or `lint`, `build`, `typecheck`, `test:e2e`).
The worker validates the directory against the checkout and resolves the
package's declaration before execution. An unscoped check retains the
repository-wide behavior. Unknown checks require an operator decision.
Generated development setup pages list the directory and evidence. Refreshing
a generated page preserves any subsequent operator edits.
Planning and verification use the repository named by each leaf. An unknown
repository is never replaced with the primary checkout. Development setup
uses the same local repository for its path and its commands.

The [repository selection tests](../../apps/core/tests/pm/scoped-repository-verification.test.ts)
cover different checks in linked repositories, missing checks and wiki provenance.

Generated criteria use a stable package scope when discovery can uniquely identify
the package. A declared package name supplies the identity where available.
Anonymous packages use their declaration contents. The worker resolves the
scope to its current directory and refuses ambiguous matches. Explicit directory
scopes still refer to the named path. Identical anonymous declarations require
distinct names for a scope to survive relocation.

The [context tests](../../apps/core/tests/pm/stable-package-checks.test.ts) and
[worker tests](../../apps/worker/tests/stable-package-checks.test.ts) cover
relocation and ambiguous identities.

## Portable snapshot credentials

Snapshot publication rejects credential-bearing data. The scanner excludes the `sk-` suffix of `task-` when it begins a word,
so ordinary text such as `task-involves` remains publishable. Other credential
checks continue to apply.
