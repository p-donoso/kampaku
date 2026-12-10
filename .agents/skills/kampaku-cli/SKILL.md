---
name: kampaku-cli
description: Operate and inspect a local Kampaku instance through the repository CLI, including isolated evaluation runs. Use when a contributor needs to discover CLI commands, start or inspect the local stack, or prepare run state safely.
---

# Use the Kampaku CLI

Use the repository's public CLI as an operator would. Do not infer command syntax from implementation details;
check the current help and the linked docs first.

## Find the commands

From the monorepo root:

```bash
./scripts/kampaku --help
./scripts/kampaku <command> --help
```

The wrapper runs the TypeScript CLI when source is present and falls back to the compiled CLI. If it reports
missing dependencies or build output, follow the root [README](../../../README.md),
[`apps/core/README.md`](../../../apps/core/README.md), and [`scripts/README.md`](../../../scripts/README.md).
The CLI command table in the Core README is a useful map; the live CLI help is authoritative when they differ.

## Resolve blocked work and read job records

The operator surfaces for a stuck work item are the CLI's own; read the rule before choosing a verb:

```bash
./scripts/kampaku projects blocked <slug>        # the rule and the command that clears it
./scripts/kampaku projects closure <item> --criterion ac-N --accept --by <who> --notes "<what was checked>"
./scripts/kampaku projects closure <item> --peer --accept --by <who> --notes "<why it passes>"
./scripts/kampaku blockers list
./scripts/kampaku blockers resolve <blocker> --by <recipient> --resolution "<what was decided>"
./scripts/kampaku projects release <item> --by <who> --notes "<a ruleless block>"
./scripts/kampaku projects verify <item>         # re-runs the item's named checks
./scripts/kampaku projects play|step|pause <slug>
```

`blockers resolve` is the current recipient's act; a blocker escalated to `kampaku` is resolved with
`--by kampaku`. A read-only job's only deliverable is its completion report: `kampaku jobs list` prints the full
id and `kampaku jobs show <uuid>` prints the record, while `get_job_ledger` for a project may truncate before the
job you need. Keep the full UUID in the run log.

## Validate a plan before approval

A plan's vertical slices say what it covers; `scope_decisions` says what it leaves out and why. Validate
both against the objective's requirement records before approving:

```bash
./scripts/kampaku plans validate --plan plan.json --requirements requirements.json
./scripts/kampaku plans validate --plan plan.json --objective "…"
```

The command prints the coverage or the refusal's issues (`uncovered_requirement`,
`scope_decision_without_reason`) with the requirement id. The same reading is
`POST /api/v1/plans/validate`.

## Ship and verify a version

A shipment is an immutable version reference plus the evidence that a stranger can consume it. The
operator surfaces are:

```bash
./scripts/kampaku projects ship <slug> --label "<label>" \
  --defer "<capability>" --known-issue "<defect>"
./scripts/kampaku projects shipments <slug>
./scripts/kampaku projects shipment <slug> [--id <shipment-id>]
./scripts/kampaku projects verify-shipment <slug> [--id <shipment-id>]
```

`projects show <slug>` prints the project's shipments with the same reference, commit and status the
other surfaces read. `ship` refuses a dirty checkout; commit or revert first. It creates an annotated
tag at `HEAD`, reproduces the commands the README fenced blocks state in a fresh clone, runs the
declared check, and records a report that states order, approved scope, artifact and evidence —
including what is missing or deferred.

`verify-shipment` is the answer to *"is this version still shippable?"*. It reports `shippable` only
when the reference still resolves, the working tree matches the shipped commit, and the declared check
passes; otherwise it exits non-zero and names the exact path (for example
`src/duration.js (deleted)`) or the failing check. A tag that resolves while the working tree differs
is two facts: the immutable reference is intact, and the checkout is not shippable.

A tag created locally is not carried by a remote until it is pushed. For a stranger off this machine,
name the short tag name in `git clone --branch <tag> <url>`; `refs/tags/...` resolves with
`git rev-parse`, not with `--branch`.

## Start and inspect a local instance

1. Follow the root [README quickstart](../../../README.md) for prerequisites, environment setup, build, and
   bootstrap.
2. Before starting services, run `./scripts/ports.sh list` or `./scripts/ports.sh check`. Use ports from
   [`docs/development/local-ports.md`](../../../docs/development/local-ports.md); never kill a process you
   did not start. Choose another declared port if one is occupied.
3. Start the local stack with the documented command (`./scripts/kampaku dev` or `up` for the model endpoint,
   Core, Worker and Web UI; `serve` for Core alone). Use `./scripts/kampaku --help` to confirm available
   operational commands, then inspect status and health through the CLI or documented operator endpoints.
4. Stop only the processes started for this task with [`scripts/stop.sh`](../../../scripts/stop.sh); a port
   that is still held after a run is an orphan, not a reason to kill an unknown process.

Keep secrets in the local environment; do not print or copy API keys into run notes, commits, or artifacts.

## Isolate evaluation runs

When running an evaluation, follow [`docs/eval/00-protocol.md`](../../../docs/eval/00-protocol.md). Create a
fresh run directory instead of pointing the CLI at a personal or live data directory:

```bash
./scripts/runs.sh new <run-id>
source .kampaku/runs/<run-id>/run.env
./scripts/ports.sh check
```

`./scripts/runs.sh list` prints the runs this checkout owns, `env <run-id>` reprints a run's environment, and
`path <run-id>` prints its directory. The run environment isolates `KAMPAKU_DATA_DIR` and `KAMPAKU_RUN_DIR`.
Assign free ports from the declared block when the run needs its own server; never share a live instance's port.
When the run measures model behavior, set `KAMPAKU_AGENT_MODEL` and `KAMPAKU_PLANNER_MODEL` to the model you are
measuring before starting the stack: the local router's `auto` can select a different planner mid-run, which
changes the plan the suite measures. Record the pinned label in the run log.
Keep raw logs and run-specific instrumentation in that ignored run directory. Remove it with
`./scripts/runs.sh rm <run-id>` when the run closes, after preserving any selected evidence according to the
archive policy.

## Keep the skill in scope

This is repository contributor guidance. Product-facing agent capabilities belong in
`packages/contracts/skills/`; this skill does not change or define those runtime skills.
