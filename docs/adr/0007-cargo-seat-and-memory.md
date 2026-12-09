# ADR-0007: Cargo, seat and memory — staffing is manufacture, not matching

- Status: Accepted
- Date: 2026-12-02
- Supersedes: two bullets of [roadmap 08](../roadmap/08-project-agent-roster.md) (*"not a cloneable
  template"*, *"not a per-agent journal"*), and the capability gate implied by
  `get_agent_capacity`.
- Related: [BOARD F-183](../eval/results/BOARD.md), [F-184](../eval/results/BOARD.md),
  [#138](https://github.com/p-donoso/kampaku/issues/138),
  [#139](https://github.com/p-donoso/kampaku/issues/139),
  [#141](https://github.com/p-donoso/kampaku/issues/141),
  [#142](https://github.com/p-donoso/kampaku/issues/142),
  [#143](https://github.com/p-donoso/kampaku/issues/143),
  [#144](https://github.com/p-donoso/kampaku/issues/144),
  [factory authority model](0005-factory-authority-model.md),
  [project lead creates seats](0006-project-lead-creates-seats.md)

## Context

Measured 2026-12-02 on eval suite 21's run `s21r3`, on the simplest request the lab has asked for: one
regex, one repository, `npm test` as the declared check.

The plan was correct — four leaves, one concern, no invented files. It then could not be executed:

```
requiredSkills:  code-implementation, testing, bug-fix
missingSkills:   code-implementation, testing, bug-fix
status:          saturated (100%, capacityLimit 2)
```

Jobs `f3aa586c` and `df505782` each spent a 24-call budget re-reading the checkout for a tool the
project's only seat does not hold, expired, and wrote nothing. The front office then asked the emperor
whether to author a skill and create a fixer seat. He said yes. The seat was created **in one turn**,
held fifteen skills, and the plan could proceed.

That result is the whole argument: **the missing capability cost one turn to manufacture and two jobs
to discover.** The product was not short of capability; it was short of a resolver, and it treated *no
seat holds this* as a wall instead of as an instruction to build one.

## Decision

### Three nouns

| Noun | What it is | Where it lives | Whose is it |
|------|------------|----------------|-------------|
| **Cargo** | A role: identity, skill pack, standing instructions, and the level it may claim. Versioned. | The catalog in the repo (`packages/contracts`), promoted to the seed catalog once proven | Every project |
| **Seat** | One instantiation of a cargo in one project: scope, parent, module, provenance | The project's roster/database | One project |
| **Memory** | What that seat has learned, as append-only entries with provenance | `agent_memories`, grown ([#138](https://github.com/p-donoso/kampaku/issues/138)) | One seat |

The separation is the load-bearing part: **capability is global, memory is local.** A cargo is portable
across projects; a seat is not, because its memory is that project's journal, knowledge pages and call
ledger. A persona is persistent *through* its memory — which is why a fresh seat of a proven cargo is
still a stranger, and why "just create a new agent" is not free.

### Capability is a specification, not an inventory

A leaf declares the skills its check needs and a level. A cargo declares the same. Neither is a demand
matched against a stock list, because the stock can be **built**:

1. Compute the gap for the leaf about to be dispatched.
2. Search the cargo catalog for the closest existing cargo that covers it.
3. **Extend before forking.** Add the missing skill to a seat that already holds this project's memory.
   Task count is not a reason to fork; only two things are — **throughput** (two leaves that can run at
   once) and **independence** (a reviewer must not be the author; governance must not be
   implementation).
4. If no cargo covers it, author it project-scoped from the closest template, instantiate, re-check.
5. Ask the operator the **first time an archetype is invented**, never for a new instance of a known one.
6. Only if no template can be adapted at all does the leaf become a wall — and then the wall names the
   skill, the level, and what the nearest cargo already covers.

**Rejected: `UNSTAFFABLE`.** Refusing the dispatch when a level is unmet makes a manufacturing problem
into a wall, and on `s21r3` it would have stopped the line dead at the thing that turned out to take one
turn to build.

**Rejected: capability as an inventory to match against** (the SFIA-as-stock-reading). SFIA is useful
here as **vocabulary and as a template spec** — it makes *"no seat holds PROG 3; the lead is GOVN 5 and
PROG 0"* a sentence, and it makes a fixer archetype checkable (a seat claiming GOVN 5 for this work is
visibly the wrong shape) — not as a census that decides whether work may proceed.

### Level is earned, not asserted

A cargo states the level it *may* claim; a seat's level is **proven** by the work it closed
([#142](https://github.com/p-donoso/kampaku/issues/142)). A seat authored this turn has only asserted
it, so its first dispatch is a **cheap probe**: one leaf, not a three-leaf plan, so a wrong cargo costs
one call instead of forty-eight.

### Memory is the durable asset, and it is append-only

Entries carry `cargoId` + `cargoVersion`, `scope` (`craft` or `project`), `entryKind`, `outcomeRef`, and
`supersededBy`. Contradictions are resolved by a new entry that supersedes; nothing is edited or
deleted, because split and merge are undecidable over a history that was rewritten.

Reflection is fed the **ledger**, not the agent's recollection of its own turn: landed files, checks,
rework, gate answers. An agent whose diff was reverted must not be able to write *that went well*.

`craft` crosses projects, `project` does not. Without that boundary, persistent memory becomes
cross-project contamination and the grade assigned to a seat is about the wrong thing.

Split and merge ([#143](https://github.com/p-donoso/kampaku/issues/143)) are what makes a persona a
structure rather than a blob — and a split is the cheapest controlled experiment the factory can run:
the same cargo with history and without, which is how the memory model proves it pays instead of being
believed.

### Promotion is a gate, not a reflex

A cargo invented for one project's odd request must not become every future plan's vocabulary. Search
before authoring; author project-scoped; promote to the seed catalog only after it has closed N leaves
without rework.

## Consequences

- `get_agent_capacity` becomes an input to provisioning, not a verdict. Its `missingSkills` answer is
  the first step of a resolver, and `saturated` is a separate reading — **capability** ("can anyone
  here do this") and **capacity** ("is that person free") are two gates with two messages, because
  today's conflation leaves the operator unable to tell whether to hire, wait or re-scope.
- Roadmap 08's checklist acquires an entity it said it would not have; its two superseded bullets are
  corrected there and here. A cargo is not a *cloneable template* — the prompt is read from a versioned
  catalog entry, not copied into an instance with no owner — and memory is not a *per-agent journal*:
  the journal keeps its meaning (the per-item evidence trail, `work_item_journal_entries`), and the
  seat's private recollection is **Memory**.
- Schema work grows `agent_memories` rather than adding a second store: a parallel memory table would
  mean two retrieval paths and two compaction policies, and the existing columns are already the embryo.
- The web vocabulary follows: the surface called *Wiki* in the operator UI is **Knowledge**
  ([#140](https://github.com/p-donoso/kampaku/issues/140)), the word the schema already uses
  (`project_documents.origin`), and the only noun in the design language borrowed from another product.
