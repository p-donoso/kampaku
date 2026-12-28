# 23. Installation script

## Metadata

- **Document:** `23 — Installation script`
- **Kind:** `deliverable`
- **Tracking issue:** https://github.com/p-donoso/kampaku/issues/254
- **Related documents:** [Local development](../development/local-ports.md), [Hybrid persistence](22-hybrid-persistence.md)
- **Last reviewed:** 2026-12-27

## Purpose

Give an operator a repeatable way to install Kampaku and start using it without assembling
commands from the development guide.

## Outcome

An operator can run a documented installer, see prerequisite failures, and verify that the
installed platform starts. Re-running the installer preserves existing project data and settings.

## Scope

### In scope

- Check supported operating systems, Node.js, npm, Git and other required tools.
- Install or build the platform, initialize its local state and expose the CLI.
- Provide actionable errors, an installation summary and start and verification commands.
- Preserve existing configuration and project data during repeated installations.

### Out of scope

- Installing system packages with elevated privileges without operator authorization.
- Configuring paid model providers or embedding credentials.
- Deploying a public service or installing projects managed by Kampaku.

## What exists now

[`scripts/install.sh`](../../scripts/install.sh) installs monorepo dependencies, builds the
workspace, bootstraps Core and installs the CLI. It expects a repository checkout. The
[quick start](../../README.md#quick-start) documents a separate developer setup.

## Definition of done

- [ ] A documented installer checks prerequisites and reports unsupported environments.
- [ ] A clean installation starts the platform and exposes the CLI.
- [ ] Re-running installation preserves existing data and configuration.
- [ ] Interrupted or failed installation reports recovery steps.
- [ ] Automated checks cover clean installation, repeat execution and failure paths.

## Gate

A clean supported environment installs, starts and verifies Kampaku using the documented
command. A second run preserves the same data. This gate remains unmeasured.

## Software scope and invariants

The installer must preserve least privilege, existing project folders and secret isolation.
It must report the supported platform and prerequisites accurately.

## Design rules

- Require explicit authorization for privileged operations.
- Keep credentials out of logs and generated files.
- Preserve local data and configuration across repeat runs.

## Work checklist

### Behavior

- [ ] Define supported installation sources and prerequisite checks.
- [ ] Implement installation, repeat execution and failure recovery.

### Operator surfaces

- [ ] Document installation, startup and verification commands.

### Evidence

- [ ] Test clean, repeated and interrupted installation in isolated environments.

## Risks and open decisions

- [ ] Decide which release artifacts and operating systems the installer supports.

## Delivery record

Pending delivery.
