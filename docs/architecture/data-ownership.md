# Data ownership

Kampaku source repositories contain platform code and design material only. Runtime persistence owns:

- projects, their external repository references and roles, project metadata, and [project context](project-context.md);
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

The manifest lives at `.kampaku/manifest.json` and identifies the format, schema version,
project and snapshot with UUIDs, and creation time in canonical UTC ISO format. Version 3
stores each snapshot in a separate generation directory.

```text
.kampaku/
  manifest.json
  .gitignore
  snapshots/<snapshotId>/
    index.json
    project.json
    agents.json
    knowledge.json
    tasks.json
```

The index records the linked repository position and SHA-256 checksums for each group.
`tasks.json` includes work, conversations, decisions and history. Records retain their original
project or task ownership, including records without a task association.
Unknown versions and extra manifest fields are rejected. Project identities survive relocation.
Versions 1 and 2 are unsupported. To retain data from an existing installation, archive its
old `.kampaku/` folder, unbind it, and bind the project again from the installation database.

## Folder persistence

The installation database remains the operational index. An operator can bind an existing
project to one of its linked local repositories from the project summary. New projects bind
automatically to the first linked local checkout with a writable grant. Projects without an
eligible checkout can be bound later. The folder must be
inside a writable filesystem grant. Publication checks the grant again on every write.
Revoking it stops publication. Binding writes the current project state into `.kampaku/`.
The project list offers folder import into a separate installation. Import validates the
snapshot in an isolated database before inserting records in one transaction. Existing
identities or conflicting shared records are rejected. The selected repository path is
rebased to the imported folder. Other repository links retain their original paths.
Additional local repositories must be inside writable grants at import.

Project seats include the lead and its descendants up to other project leads. Referenced
agent definitions and required shared skills are included. Unscoped conversations, private
memories without a project, platform settings, credentials, worker registrations and
platform authorization events stay local. Credential-shaped values prevent publication.
Live job leases and conversation turns are removed from snapshots, and lease identifiers in
history are hashed. Unfinished jobs are paused on import.
Review and authorize execution again in the destination installation.

Committed changes mark the bound project dirty. Publication writes and syncs a new snapshot
before atomically replacing the manifest. A pending snapshot identity and dirty flag allow
recovery on restart. Changed or missing folder state stops publication and exposes an error
in the project summary. Unbinding preserves both the installation records and the last folder
copy. A failed publication can follow a committed database write. Resolve the reported
conflict before relying on the folder copy.

A folder has one writer. Independent installations must use separate copies. External changes
are detected on the next publication and are never automatically merged. Back up the folder
as a unit, including the manifest and its referenced snapshot. Keep `.kampaku/` private and
exclude it from public source control. A local `.gitignore` excludes the snapshots by default.
The snapshot may contain private project content.

The REST operations are `GET` and `POST /api/v1/projects/:idOrSlug/folder-persistence`,
`POST /api/v1/projects/:idOrSlug/folder-persistence/retry`,
`POST /api/v1/projects/:idOrSlug/folder-persistence/unbind`, and
`POST /api/v1/projects/import-folder`. Bind and import accept a JSON object with `folder`.
