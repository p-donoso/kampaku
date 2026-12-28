# 6. Project context

- **Document:** `06 — Project context`
- **Kind:** `deliverable`
- **Tracking issue:** [#7](https://github.com/p-donoso/kampaku/issues/7)
- **Related documents:** [statute](../product/software-factory.md),
  [agnosticism invariants](../concepts/agnosticism-invariants.md), [eval 20](../eval/20-multi-repo-and-services.md)
- **Last reviewed:** 2026-12-28

## Purpose

Give every station a durable, provenance-aware view of the software project it is working on.

## Outcome

Agents and operators can identify the project, repositories, technical shape, constraints, checks,
and current risks without treating an unknown value as fact.

## Scope

### In scope

- [x] Canonical project identity, repository links, technical shape, and delivery context.
- [x] Provenance, freshness, and explicit unknown states.

### Out of scope

- [x] Private agent memory or a copy of the repository.
- [x] A fixed project taxonomy or assumed toolchain.

The project entity should give the front office, leads, workers, inspectors, and the operator a
shared starting point. It should expose context, not pretend that undiscovered values are facts.

## Identity and purpose

- Stable project id and slug.
- Human-readable name and concise purpose.
- Work-order summary and current objective.
- Lifecycle state: proposed, active, paused, shipped, archived, or blocked.
- Responsible lead and operator-visible ownership.

## Repository relationship

- One or more explicit repository links, each with a stable id and local or remote location.
- Repository role: primary, dependency, service, deployment, or documentation.
- Default repository and project-relative working path.
- Branch or version reference used for the current work order.
- Repository existence and access status, with verification timestamp.
- Required project-local documentation path, normally `docs/`.

## Technical shape

- Project type: application, service, library, SDK, infrastructure, pipeline, tooling, or other
  technical artifact.
- Architecture shape: single package, monorepo, multi-repo, service system, embedded, or discovered
  alternative.
- Languages and major toolchains, including polyglot subdirectories.
- Build, test, lint, format, package, and run commands discovered from the repository.
- Runtime, deployment targets, and relevant environments.
- External services, interfaces, schemas, and compatibility constraints.

## Operating constraints

- Scope boundaries and explicit non-goals.
- Security, data-handling, dependency, and licensing constraints.
- Required approvals and human decisions.
- Resource, time, platform, or compatibility limits.
- Branching, release, and versioning expectations.

## Quality and delivery

- Existing test strategy and known coverage gaps.
- Acceptance evidence expected for the current objective.
- Verification capabilities available and unavailable.
- Shipment definition and reproducibility requirements.
- Current risks, blockers, and deferred decisions.

## Provenance rules

Every value should carry a state such as:

- **Declared** — supplied by the operator or work order.
- **Discovered** — read from the repository or environment.
- **Verified** — confirmed by an executed check or inspection.
- **Stale** — previously known but not confirmed after relevant change.
- **Unknown** — not yet available.

Agents must see the value, its provenance, and its last verification time. A missing or stale value
should trigger discovery or a durable question when it affects planning, execution, or shipment.

## Boundary

The project entity should summarize durable context. It should not become a second repository, a
free-form agent memory store, or a catalog of assumptions. Detailed implementation knowledge stays
in the repository and its `docs/`; shared operational conclusions are projected into the wiki.

## What exists now

The project stores a versioned context snapshot with provenance and freshness. See the
[architecture](../architecture/project-context.md) for discovery limits, the API, and decision projections.

## Design rules

- [x] Prefer discovered facts over defaults.
- [x] Keep repository `docs/` distinct from shared operational knowledge.
- [x] Keep project context bounded and project-scoped.
- [x] Preserve repository, architecture, and language agnosticism.

## Work checklist

- [x] Define the canonical project-context schema.
- [x] Link every project to one or more verified repositories.
- [x] Store project type, architecture, languages, and discovered toolchains.
- [x] Store native build, test, lint, package, and run commands with provenance.
- [x] Store scope, constraints, ownership, risks, blockers, and decisions.
- [x] Expose freshness and verification state for every discovered value.
- [x] Project only relevant context to each agent role.
- [x] Keep repository documentation and shared knowledge distinct.
- [x] Test greenfield, brownfield, polyglot, and multi-repository projects.
- [x] Refuse a project whose declared deliverable is not software, in product language.

## Definition of done

Every box ticked closes this deliverable. Nothing here needs a judgement call.

- [x] A project exposes repositories, toolchain, project type, and architecture shape, each with provenance and freshness
- [x] A value that was not verified reads `Unknown`, never as a fact
- [x] A planning, execution, or shipment decision can name the verified project fact it used
- [x] Tested on greenfield, brownfield, polyglot, and multi-repository projects
## Gate

**Every planning, execution, and shipment decision can name the verified project fact it used, or
state that the fact is Unknown.** A value with no provenance and no freshness is not context; it is an
assumption the factory is about to template. This is principle 9 of the
[development principles](../development/principles.md) applied to the project entity.

Scored by [eval 19](../eval/19-brownfield-and-legacy.md), [20](../eval/20-multi-repo-and-services.md),
and the discovery half of [18](../eval/18-language-agnostic.md).

## Software scope and invariants

`Project type` in this schema enumerates **technical artifacts only** — application, service,
library, SDK, infrastructure, pipeline, tooling, embedded target — because the project entity is the
container for a software work order ([statute](../product/software-factory.md)). A request whose
deliverable is not software is refused at intake and never becomes a project, so this entity needs no
field for it and must not grow one.

Discovery is what makes the three invariants real. Because language, project type, and architecture
are recorded with provenance from discovery or explicit operator declarations, a polyglot
monorepo, a legacy service, and a single embedded package are all expressible without the factory
carrying a default ([invariants](../concepts/agnosticism-invariants.md)). Repository links stay
plural and external: a project references repositories, and is never one.

## Risks and open decisions

- Expired or changed observations are marked stale and refreshed before planning or dispatch.
- Context remains bounded and separate from repository documentation and shared knowledge.
- Repository links retain distinct roles and identities. Execution requires a verified readable checkout.
- Coordinated changes across modules in one repository remain deferred to a later capability phase.
  Package-scoped checks remain covered by [quality and testing](03-quality-and-testing.md).

## Delivery record

Implemented in the project context snapshot, public API, CLI, project summary, planning, dispatch and shipment.
The [context tests](../../apps/core/tests/application/project-context.test.ts) and
[decision locks](../../apps/core/tests/eval/eval-project-context.test.ts) cover the required project shapes,
provenance, stale evidence and relocation. Non-software intake remains governed by the software scope gate.
