# Data ownership

Kampaku source repositories contain platform code and design material only. Runtime persistence owns:

- projects, their external repository references and roles, and project metadata;
- work items, jobs, execution events, and append-only attempt history;
- agent and worker registrations;
- acceptance criteria and the evidence records that cover them;
- wiki pages, journal entries, and knowledge indexes with provenance;
- questions, blockers, completion reports, and shipment reports;
- model usage, budgets, and audit records;
- opaque references to secrets.

Secret values belong in a dedicated secret store. Project source remains in its own external
repositories and may be materialized temporarily on a worker for an authorized job. A project may
reference several repositories; the project record owns the set and the roles, and each work item
states which repositories it touches.

Nothing about a project's source is copied into this platform tree, and no credential, token, or key
belongs in a project artifact — the worker scans writes for secret-shaped content.

See [Domain model](../concepts/domain-model.md) for vocabulary and the
[product statute](../product/software-factory.md) § Vocabulary for the factory view.

## Portable project contracts

The [ownership registry](../../apps/core/src/persistence/project-portability.ts) accounts for every
current SQLite table. Its scopes describe the intended export boundary.

- **Platform** records remain in the installation.
- **Project** records follow their explicit project identity or the documented parent relationship.
- **Scoped** records require a row-level decision. Unresolved records stay in the installation.
  Agent definitions and seed skills are shared until a project seat or project-owned skill is resolved.
  Private memory remains restricted to its owning seat.

The initial manifest lives at `.kampaku/manifest.json` and identifies the format, schema version,
project and snapshot with UUIDs, and creation time in canonical UTC ISO format. Identities are
preserved across relocation. Unknown versions and extra manifest fields are rejected. A snapshot
identity distinguishes exports of the same project.

The manifest contains no credentials or source files. Future record export must explicitly select
fields and resolve references. Secret values remain in the installation secret store and portable
records may contain only opaque references. Import must validate all records and relationships
before writing, reject conflicting identities by default, and recover interrupted writes without
partially replacing a project. Record encoding, concurrency and migration remain undecided.
