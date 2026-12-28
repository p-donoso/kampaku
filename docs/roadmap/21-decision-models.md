# 21. Decision models for software work

- **Document:** `21 — Decision models for software work`
- **Kind:** `deliverable`
- **Tracking issue:** [#242](https://github.com/p-donoso/kampaku/issues/242)
- **Related documents:** [Operator attention](14-operator-attention.md), [Reversal and retraction](15-reversal-and-retraction.md)
- **Last reviewed:** 2026-12-17

## Purpose

Software work involves choices among alternatives. Explicit decision models can make the criteria,
evidence and authority behind consequential choices inspectable.

## Outcome

Kampaku can record and apply a decision model to a software-work choice, surface uncertainty and
route decisions to the authorized operator when required.

## Scope

### In scope

- Define a bounded representation of alternatives, criteria, evidence and decision authority.
- Support evaluating alternatives and recording the rationale and uncertainty.
- Persist the decision and expose it to operators and downstream work.
- Demonstrate the model on a representative software decision.

### Out of scope

- General-purpose decision software outside software work.
- Automatic approval of decisions reserved for humans.

## What exists now

[Operator attention](14-operator-attention.md) discusses deriving a decision model from project
context. The specific representation and evaluation method remain to be established.

## Definition of done

- [ ] A documented model represents alternatives, criteria, evidence and authority.
- [ ] Evaluation records rationale and uncertainty with references to evidence.
- [ ] Human gates remain effective for decisions requiring approval.
- [ ] Operators can inspect and revise decisions with history preserved.
- [ ] Tests demonstrate a representative choice and missing or conflicting evidence.

## Gate

A software-work scenario produces a traceable decision and routes a required approval to its
authorized operator. This gate remains unmeasured.

## Software scope and invariants

Preserve [agnosticism](../concepts/agnosticism-invariants.md), project isolation, least privilege,
durable state and criterion-level evidence.

## Design rules

- Reuse existing decision and approval records where applicable.
- Keep assumptions and uncertainty visible.

## Work checklist

### Model and contracts

- [ ] Define the representation and its relationship to existing approvals.

### Behavior

- [ ] Implement evaluation, persistence and revision.

### Operator surfaces

- [ ] Expose rationale and approval requests.

### Evidence

- [ ] Test decisions, revisions and authority boundaries.

## Risks and open decisions

- [ ] Choose an evaluation method appropriate to available evidence and avoid unsupported precision.
- [ ] Determine which decisions warrant a model and which remain routine.

## Delivery record

Pending delivery.
