# 20. Kampaku as an MCP server

- **Document:** `20 — Kampaku as an MCP server`
- **Kind:** `deliverable`
- **Tracking issue:** [#241](https://github.com/p-donoso/kampaku/issues/241)
- **Related documents:** [Software-factory statute](../product/software-factory.md), [Security model](../security/security-model.md)
- **Last reviewed:** 2026-12-17

## Purpose

External agents and developer tools should be able to request and inspect Kampaku software work
through the Model Context Protocol (MCP).

## Outcome

An authorized MCP client can discover capabilities, submit software work and retrieve its status
and evidence through the existing control plane.

## Scope

### In scope

- Expose a documented MCP server with tools for scoped work submission and inspection.
- Map calls to existing authorization, approval and execution paths.
- Return structured identifiers, states, errors and evidence references.
- Provide client configuration and integration tests.

### Out of scope

- Giving clients unrestricted workspace or execution access.
- Replacing the control plane or requiring a particular client.

## What exists now

The [statute](../product/software-factory.md) defines the factory boundary. This deliverable adds
an MCP entry point; the current repository has not been verified for existing protocol support.

## Definition of done

- [ ] An MCP client discovers and invokes documented tools.
- [ ] Submitted work follows existing project permissions and human approval gates.
- [ ] Clients can inspect work state and evidence without crossing project boundaries.
- [ ] Integration tests cover unauthorized calls, invalid inputs and interrupted requests.
- [ ] Setup and supported transports are documented with a working example.

## Gate

An independent MCP client completes a scoped submission and inspection round trip, while
unauthorized requests are denied. This gate remains unmeasured.

## Software scope and invariants

Preserve [agnosticism](../concepts/agnosticism-invariants.md), project isolation, least privilege,
durable state and truthful evidence.

## Design rules

- Reuse control-plane contracts and authorization.
- Avoid exposing secrets or raw privileged execution tools.

## Work checklist

### Model and contracts

- [ ] Define tool schemas and error mappings.

### Behavior

- [ ] Implement the server and scoped control-plane integration.

### Operator surfaces

- [ ] Document client setup and examples.

### Evidence

- [ ] Test the client round trip and permission boundaries.

## Risks and open decisions

- [ ] Select initial transport and authentication based on supported deployment environments.
- [ ] Define retry behavior for submissions to prevent duplicate work.

## Delivery record

Pending delivery.
