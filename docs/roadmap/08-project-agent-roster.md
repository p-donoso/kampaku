# 8. Project agent roster

- **Document:** `08 — Project agent roster`
- **Kind:** `deliverable`
- **Tracking issue:** [#9](https://github.com/p-donoso/kampaku/issues/9)
- **Related documents:** [statute](../product/software-factory.md),
  [agnosticism invariants](../concepts/agnosticism-invariants.md),
  [agent hierarchy](../architecture/agent-hierarchy.md), [eval 03](../eval/03-stations-and-staffing.md)
- **Last reviewed:** 2026-12-02

## Purpose

Define how a project lead creates a bounded, durable team of agent instances from reusable skills.

## Outcome

Each agent has an explicit role, scope, parent, skills, memory boundary, and provenance. Multiple
instances of one skill can serve separate modules without sharing private context.

## Scope

### In scope

- [ ] One `Agent` entity with role, relationship, scope, skill, and memory metadata.
- [ ] Project-lead-owned staffing and auditable roster changes.

### Out of scope

- [ ] A separate `Specialist`, `Seat`, or `Sub-agent` entity.
- [ ] Cross-project memory or authority granted by a skill.

## Two different things

### Skill catalog

A reusable catalog of capabilities and instructions: programming, testing, UX/UI, security, data,
operations, legal and compliance, and other project-relevant expertise. A skill has no project
memory and does not own work by itself.

### Project agent roster

The instantiated team for one project. Each agent uses one or more skills, has a responsibility,
reports to a parent, receives project and module context, and owns private memory for its work.

The same skill may be used by multiple agents. Those agents are not interchangeable: their memory,
scope, decisions, and context remain separate.

## The seat

An agent instance is a **seat**: a role bound to a scope, holding a skill set, reporting to a parent.
The word is useful because it names what the instance *is* — and because the thing it replaces was
implicit.

A seat is **not a new entity.** It is the name for the fields an `Agent` instance must carry
explicitly. [09](09-domain-model-naming.md) requires keeping one `Agent` entity with roles and
relationships as data, and a parallel class with its own lifecycle would be the "equivalent entity"
the phase template forbids. So:

| Seat attribute | Why it exists |
|----------------|---------------|
| **role** | What this seat answers for. Data, not a naming convention |
| **scope** | Project, plus the module or repository the seat works in. Two seats of the same role in different modules are different seats |
| **skills[]** | The capabilities *this* seat needs, not the ones its name suggests |
| **parentId** | Who it reports to. Already implemented and working |
| **provenance** | Why the seat was created, and from what evidence |

### What the implementation does today, and why that is the gap

Measured 2026-09-24 against `apps/core/src`:

| Question the seat should answer | How it is answered now |
|--------------------------------|------------------------|
| Which project does this agent belong to? | **Not on the agent.** `AgentRecord` has no `projectId`; the project points at its lead (`projectLeadAgentId`) and everything else is assumed to descend from it |
| What role is it? | By **slug suffix** (`-qa`, `-frontend`, `-backend`) |
| Which skills does it get? | By **slug suffix**, in `PROJECT_TEAM_SKILL_MAP`. A name outside the list receives **no skills at all** |
| What module does it work in? | **Not expressed.** Nothing distinguishes two agents of the same role in two modules except their names |

The consequence is that a seat's identity depends on somebody naming it correctly, and the same
question — *what is this agent and what may it do?* — is answered in **three** places with three
incompatible rules: `PLATFORM_TEAM_TREE` (hand-written prompts), `PROJECT_TEAM_SKILL_MAP` (suffix →
skills), and `agent-scope.ts` (`PLATFORM_ROLE_SUFFIXES` plus `FRONTEND_HINT_WORDS` /
`BACKEND_HINT_WORDS`, which still carry vocabulary from one past run). That is the over-complexity
this phase removes, not the seat model.

### The cargo above the seat, and the memory inside it

[ADR-0007](../adr/0007-cargo-seat-and-memory.md) settles three nouns this document left implicit, and
supersedes the two bullets that used to sit here.

| Noun | What it is | Whose is it |
|------|------------|-------------|
| **Cargo** | A role — identity, skill pack, standing instructions, the level it may claim — versioned | Every project, from the catalog |
| **Seat** | One instantiation of a cargo in one project: scope, parent, module, provenance | One project |
| **Memory** | What that seat has learned, append-only, with provenance on every entry | One seat |

**Capability is global, memory is local.** A fresh seat of a proven cargo is still a stranger to that
repository, which is why *"just create a new agent"* is not free and why `s21r3` spent two 24-call jobs
rediscovering a checkout the platform already had a seat for. Extend before forking: task count is not a
reason to fork, only throughput and independence are.

This corrects the two claims that used to be here:

- **A cargo is a template, and that is not a divergent duplicate.** The old bullet refused cloning
  because *a clone would carry a stale prompt* — true, and the reason the prompt belongs to a versioned
  catalog entry rather than to a copied instance. Reuse reads the version; it does not fork the text.
- **Memory is not the journal, and the journal is not memory.** The journal keeps its meaning — the
  per-item evidence trail (`work_item_journal_entries`, `projectId` + `workItemId` with
  `fromAgentId` / `toAgentId`) — which is correct for handoffs and public to the project. **Memory** is
  the seat's own recollection: `craft` entries cross projects, `project` entries do not, and a
  contradiction is resolved by a new entry that supersedes rather than by an edit.

A capability gap is a manufacturing order, not a wall: the resolver computes the gap, searches the
catalog, extends an existing seat, or authors a cargo from the closest template — and asks the operator
only the first time an archetype is invented. The level a cargo claims is earned by the work the seat
closed, so a newly authored seat's first dispatch is a cheap probe: one leaf, not three.

## Authority flow

1. Kampaku receives and accepts the work order, identifies the responsible project lead, and
   delegates the project session.
2. The project lead reads the project context and proposes the roster required by the repository,
   objective, modules, and risks.
3. The lead creates or requests agents and sub-agents with bounded responsibilities and reporting
   lines.

> **Steps 2–3 were broken and are now fixed.** Measured 2026-09-24: `create_sub_agent` authorized an
> actor holding `system-agent-roster` or `workflow-specialist-delegation`, and a project lead held
> neither — so the lead could not create the seats it proposed, while the specialists it managed could.
> The authority was inverted relative to this document ([BOARD F-021](../eval/results/BOARD.md)).
> [ADR-0006](../adr/0006-project-lead-creates-seats.md) resolves it: a project lead may create
> sub-agents bounded to its own subtree, authorized by `projectLeadAgentId` rather than by a delegation
> skill. What remains open is the *shape* of the seat — role, module scope, and skills derived from
> discovered aspects rather than from the slug — which is this phase's checklist below.
4. Agents plan and execute within their project, parent work item, skill, and sandbox boundaries.
5. The lead coordinates the team and escalates decisions, blockers, and staffing changes.

Kampaku is the front office and does not directly design every project team. The lead owns team
formation because the lead has the project context needed to decide which responsibilities exist.

## Example

A project with two independent modules may instantiate:

- `ux-ui-module-a`, using the UX/UI skill and module A context;
- `ux-ui-module-b`, using the UX/UI skill and module B context.

They share capability definitions but not private memory or ownership. A lead may add a shared
reviewer when the modules need a cross-module consistency check.

### The shipped roster and catalog are a seed, not a taxonomy

The agents and skills that ship in `packages/contracts/skills/` and `PLATFORM_TEAM_TREE` are a
**starting set**: the initial stations the factory knows about, offered as suggestions. They are not
an enumeration of the roles that exist, and they are not a closed list.

- **A project is staffed from its own evidence**, not from the seed set. A repository containing
  prompts, a schema, a pipeline, an embedded target, or a compatibility surface gets a seat for that
  aspect whether or not a skill already exists for it.
- **When nothing in the catalog fits, the factory authors what it needs** — a new skill, a new seat,
  or both. That path is specified in [18](18-self-extension.md), because a seed set that cannot grow
  is a taxonomy in disguise and would fail the second project that does not resemble the first.
- **Adding a capability is data, not a code path.** This is [invariants §1](../concepts/agnosticism-invariants.md)'s
  rule for toolchains, applied to skills and stations: a new role must be authorable without editing
  the delegator's business logic.

The seed set is therefore measured on two things only: whether it covers the platform's own work, and
whether the path that grows it actually works.

## Required agent metadata

Each instantiated agent should expose:

- stable id and role name;
- parent and project id;
- assigned skill ids;
- repository, module, and work-item scope;
- responsibility and non-goals;
- private-memory boundary;
- reporting and escalation path;
- lifecycle state and availability;
- creation reason and provenance.

## Invariants

- No agent is created merely because a skill exists.
- No skill grants authority by itself.
- No role exists to perform non-software work; a request for that work is refused at intake, before
  staffing is considered.
- No private memory crosses project or agent boundaries without an explicit, auditable projection.
- Staffing follows discovered project aspects and approved scope.
- The roster remains durable across chat closure, process restart, and model changes.

## Design rules

- [ ] Model differences with roles and relationships before adding entities.
- [ ] Staff from discovered project aspects and approved scope.
- [ ] Keep private memory project- and agent-scoped.
- [ ] Make proposed and actual rosters comparable.

## Work checklist

- [ ] Define one canonical `Agent` entity with role and relationship metadata.
- [ ] Give the seat its explicit attributes: role, project and module scope, skills, parent, and
  provenance — as fields on `Agent`, not as a parallel entity.
- [ ] Derive a seat's skills from its role and discovered aspects, and delete the three suffix
  heuristics (`PROJECT_TEAM_SKILL_MAP`, `PLATFORM_ROLE_SUFFIXES`, `FRONTEND_HINT_WORDS` /
  `BACKEND_HINT_WORDS`).
- [ ] Make a project lead able to create the seats it proposes, with the boundary decided in an ADR
  ([F-021](../eval/results/BOARD.md)).
- [ ] Report, rather than silently accept, a seat whose name matches no known role: today it is
  created with zero skills.
- [ ] Prove the seed set is not a taxonomy: staff a project whose aspects have no matching seed skill,
  and author the missing skill instead of degrading the plan.
- [ ] Define parent, child, lead, and specialist relationships without duplicate classes.
- [ ] Let the project lead propose staffing from project context.
- [ ] Support multiple instances of one skill with separate scope and memory.
- [ ] Introduce the cargo as a versioned catalog entry, and pin `cargoVersion` on every seat and on
  everything a seat writes ([#139](https://github.com/p-donoso/kampaku/issues/139)).
- [ ] Resolve a capability gap by manufacturing a seat — search, extend, author, re-check — instead of
  refusing the dispatch; ask the operator only for a new archetype
  ([#141](https://github.com/p-donoso/kampaku/issues/141), [F-183](../eval/results/BOARD.md)).
- [ ] Give the seat a memory with provenance — `cargoVersion`, `scope`, `entryKind`, `outcomeRef`,
  `supersededBy` — append-only, `craft` crossing projects and `project` not
  ([#138](https://github.com/p-donoso/kampaku/issues/138)).
- [ ] Compact that memory into a digest so recall stays cheap whatever the seat's tenure
  ([#144](https://github.com/p-donoso/kampaku/issues/144)), and support split and merge over its
  entries ([#143](https://github.com/p-donoso/kampaku/issues/143)).
- [ ] Grade a seat by the work it closed and not by its call count, and route a minority of jobs to the
  runner-up cargo so it can be graded too ([#142](https://github.com/p-donoso/kampaku/issues/142)).
- [ ] Enforce project, module, task, skill, and sandbox boundaries.
- [ ] Persist reporting lines, delegation, lifecycle, and availability.
- [ ] Prevent private memory from crossing agent or project boundaries.
- [ ] Show the roster consistently in chat, CLI, REST, and web.
- [ ] Create exactly the roster that was proposed, or state the difference and why.

## Definition of done

Every box ticked closes this deliverable. Nothing here needs a judgement call.

- [ ] The seat's fields are explicit on `Agent`: role, project and module scope, skills, parent, provenance
- [ ] A seat's skills come from its role and discovered aspects, not from its name
- [ ] Staffing creates exactly what it proposed, or states the difference and why
- [ ] The roster is consistent on chat, CLI, REST, and web
## Gate

**Every instantiated agent has a scope, a parent, and an oracle, and the roster is exactly what was
proposed.** Staffing must create what it described; a role whose description claims six members while
the tree holds five is a durable false claim ([BOARD F-006](../eval/results/BOARD.md)).

Scored by [eval 03](../eval/03-stations-and-staffing.md) and the authority tests in
[eval 04](../eval/04-capability-boundary.md).

## Software scope and invariants

Staffing follows **aspects that exist on disk** — a schema, a pipeline, a platform, a compatibility
surface, an embedded target — and never a fixed team taxonomy. That is the staffing half of
project-type and architecture agnosticism ([invariants](../concepts/agnosticism-invariants.md)), and
it is also the scope boundary: a role is created because software in this repository needs that
responsibility, not because the skill catalog contains a matching name.

Two constraints carry over from [statute](../product/software-factory.md) and must not weaken as the roster grows:

- **No agent is created merely because a skill exists**, and no skill grants authority by itself.
- **Private memory does not cross a project or agent boundary** without an explicit, auditable
  projection. Repository isolation applies to memory as much as to files: one project's context must
  never become another project's starting point.

## Risks and open decisions

- [ ] Role names may recreate a hidden suffix taxonomy; derive skills from structured aspects.
- [ ] A lead may overstaff modules; require scope and responsibility for each seat.
- [ ] Roster projections may leak private memory; test isolation at every surface.

## Delivery record

Not started. Filled when the definition of done is fully ticked.
