# 3. Quality and testing

- **Document:** `03 — Quality and testing`
- **Kind:** `deliverable`
- **Tracking issue:** [#5](https://github.com/p-donoso/kampaku/issues/5)
- **Related documents:** [execution assurance](../architecture/execution-assurance.md) — **the policy
  this deliverable implements**, [statute](../product/software-factory.md) § Gates,
  [agnosticism invariants](../concepts/agnosticism-invariants.md),
  [eval 18](../eval/18-language-agnostic.md), [eval 24](../eval/24-execution-assurance.md)
- **Last reviewed:** 2026-09-24

> **The policy is not here.** What counts as verification, the closure rules, and the quality policy
> live in [execution assurance](../architecture/execution-assurance.md), because they are standing
> properties of the product. This document is the **work** that makes one part of that policy true:
> deriving evidence from the project instead of from a template.

## Purpose

The policy says acceptance evidence comes from the project's own toolchain
([invariants §1](../concepts/agnosticism-invariants.md)). Today that holds for **execution** and not
for **discovery**:

- `run_check` resolves a toolchain-neutral name against the repository, and `install_dependencies`
  fails closed. That landed 2026-09-24.
- What the repository declares is **not persisted on the project**, so planning re-discovers it or
  guesses, and no surface can show what the factory thinks the toolchain is.
- A check cannot be scoped to one package, so on a monorepo the root's check runs for a package's
  change.
- The seeded wiki pages still hand every project an `npm install` / `npm test` / `npm run build` page —
  the seeded-README defect in a second location.

Left alone, a project can be planned against a toolchain nobody read, and a monorepo's slices cannot
be verified in isolation.

## Outcome

Every criterion's check is traceable to a file in the project, the discovered toolchain is a durable
fact other stations read, and no artifact the factory writes documents a command the checkout cannot
run.

## Scope

### In scope

- [x] Persist the discovered toolchain on the project, with provenance and freshness, so planning
      derives criteria from it instead of re-discovering or guessing.
- [x] Scope a check to one package, so a package's `test` is not the repository root's.
- [x] Derive a criterion's check from the project when the criterion states none, and raise a question
      when nothing is discoverable.
- [x] Make every seeded artifact honest: no command documented that the checkout cannot run, including
      the default wiki pages.
- [x] Close the lock gap on the suites that score this: cite committed tests, not a manual run.

### Out of scope

- [ ] The verification policy itself. [Execution assurance](../architecture/execution-assurance.md)
      owns it; changing what counts as verification is not part of finishing discovery.
- [ ] The evidence contract's shape. It is defined and stable.
- [ ] The audio-verification gap ([BOARD F-009](../eval/results/BOARD.md)). It is a missing
      *capability*, not a discovery problem, and it is tracked separately.

## What exists now

Initial measurement 2026-09-24. Implementation status is recorded below and in the delivery record.

| Piece | State |
|-------|-------|
| `run_check` resolves a neutral name against the repository | **Done.** `project-toolchain.ts`: a data table of profiles (Node, Python/Poetry, Rust, Go, Maven, Gradle, Elixir, Ruby, .NET, PHP, Dart, CMake, Zig, Make, just), each command carrying the file that justifies it |
| `install_dependencies` runs the project's installer | **Done.** Fails closed naming the manifests it looked for |
| Required-check inference recognises non-Node criteria | **Done.** A criterion naming `pytest` produces a `test` requirement; before, it produced none |
| The seed and fallback plan leaves assert no ecosystem | **Done.** Locked by `scaffold-toolchain-neutrality.test.ts` |
| Discovery persisted on the project | **Implemented.** Persisted in project context with provenance and freshness. |
| Package-scoped checks | **Not done.** Discovery reports a nested package's toolchain rather than running it, because a check name has no directory |
| Seeded wiki pages | **Implemented.** Generated development setup uses discovered checks |

## Definition of done

Every box ticked closes this deliverable.

- [x] The discovered toolchain is persisted on the project with provenance and freshness
- [x] Planning derives a criterion's check from the persisted toolchain, not from a re-discovery or a template
- [x] A check can be scoped to one package, proven on a monorepo where a sibling package's change does not re-run it
- [x] A repository with no discoverable check and no stated intent produces a question, not an invented command
- [x] No artifact the factory writes — including the default wiki pages — documents a command the checkout cannot run
- [x] The suites that score this cite committed automated tests
- [ ] Board row F-003 closes with a fresh suite run, not with a code change

## Gate

**Acceptance evidence for every project is derived, persisted, and traceable to a file in that
project** — on a non-default toolchain, on a polyglot repository, and on a monorepo where the change
lands in one package.

Scored by [eval 18](../eval/18-language-agnostic.md) (toolchain discovery and polyglot),
[eval 19](../eval/19-brownfield-and-legacy.md) (an existing repository's own checks), and
[eval 24](../eval/24-execution-assurance.md) (the evidence machinery), each on a fresh data dir.

## Software scope and invariants

**Language-agnostic** is the invariant this deliverable *is*. Adding a toolchain must stay data, not a
code path: a new profile is a row in the table, and if adding one requires editing planning or
execution logic, this deliverable has failed even if the profile works.

**Project-type-agnostic.** Brownfield and maintenance work is where discovery matters most, because
the repository already has opinions the factory did not write. The persisted toolchain must record what
was *found* in a checkout the factory did not author, not a profile it inferred from a template.

**Architecture-agnostic.** Package-scoped checks are the monorepo requirement. Without them, every
change in a forty-package repository verifies the whole workspace, which is both slow and wrong: it
proves the root's checks, not the changed package's.

**Scope.** This deliverable narrows nothing about the product and widens nothing about the deliverable.
It makes an existing promise true. A check that cannot be discovered is a **question**, never an
invented command — inventing one is the defect this work exists to remove, and the refusal boundary is
unchanged.

## Design rules

- [x] Discovery reads the repository; it never infers from the platform's own stack.
- [x] Every discovered command carries the file that justifies it.
- [x] A plausible-but-undeclared command is a named near miss, not a guess.
- [x] Persist what was found, with freshness, so a stale value is visible rather than silently reused.
- [x] Adding a toolchain is one data entry and no branching.
- [x] Fall back to a question, never to a default.

## Work checklist

### Discovery and persistence

- [x] Define the persisted shape: profiles, commands, evidence, and the revision observed against.
- [x] Persist on the project through [06](06-project-context.md)'s context schema.
- [x] Expose freshness so a changed repository marks the toolchain stale.
- [x] Wire planning to read the persisted toolchain before discovering again.

### Package scope

- [x] Give a check a directory, so `test` in a package is that package's.
- [x] Report a nested package's toolchain as scopable rather than as a near miss.
- [x] Test on a monorepo: a one-package change re-runs one package's checks.

### Seeded artifacts

- [x] Make the default wiki pages assert no ecosystem, as the seed and plan leaves already do.
- [x] Extend `scaffold-toolchain-neutrality.test.ts` to cover them.

### Evidence

- [x] Author the automated tests [eval 18](../eval/18-language-agnostic.md) cites, so the suite is not capped at 9.
- [ ] Re-run [eval 18](../eval/18-language-agnostic.md), [19](../eval/19-brownfield-and-legacy.md), and [24](../eval/24-execution-assurance.md) on a fresh data dir.
- [ ] Close [F-003](../eval/results/BOARD.md) with that run, and record what it found.

## Risks and open decisions

- [x] **Persistence can freeze a wrong answer.** A toolchain read once and stored becomes a claim with
      a timestamp. If freshness is not enforced, discovery is replaced by a stale cache, which is worse
      than re-reading. Freshness is not optional here.
- [x] **Package scope needs a stable package identity.** "The package this criterion belongs to" must
      survive a directory rename, or checks silently stop running. Depends on [06](06-project-context.md).
- [x] **A large repository makes discovery expensive.** Bounded traversal is already in place; the
      persisted form must not re-introduce an unbounded walk on every plan.
- [ ] **This deliverable can be scored by a suite that has never run.** Every box except the last can
      be true while [eval 18](../eval/18-language-agnostic.md) remains `not run`. The last box exists
      precisely so this cannot close on code alone.

## Delivery record

Implementation committed on `feature/quality-and-testing`. Project context stores declared checks with
provenance and freshness. Planning and execution use package-scoped checks. Generated development
setup uses discovered commands and preserves operator edits.

The full automated test matrix, typecheck, lint, contracts, documentation, build and automated
evaluation locks passed on 2026-12-28. The latest core matrix reported 1,563 passed and 2 skipped.
The automated evaluation locks reported 457 passed and 1 skipped.

**Live evaluation remains pending.** On `4c56155`, bounded isolated attempts at
[18](../eval/18-language-agnostic.md) and [19](../eval/19-brownfield-and-legacy.md)
did not produce a complete verifiable result with local models, including Colibri.
The guided Colibri legacy run changed both files and passed the original runner,
but altered zero-value handling and left its first item blocked. A model-free [discovery probe](../eval/18-language-agnostic.md)
verified declared commands on the scenario checkouts. The
[24 API probe](../eval/24-execution-assurance.md) passed cuts 1–8, including
actual Python and Rust checks, using an operator-controlled worker. CLI, web and HTTP agreed, and retry history was retained.
The chat read timed out and full fixture coverage remains unverified. No fresh full-suite verdict is
claimed. F-003 retains its historical disposition and requires fresh suite
evidence for this deliverable. Issue #5 remains open.

On 2026-12-28, bounded attempts with FreeLLMAPI `auto:developers` confirmed
the tool-call smoke but did not complete the live 18 or 19 planning runs.
Suite 24's API cuts passed with an operator-controlled worker; its chat read
timed out. The 18 discovery probe also identified missing `setup.cfg` Python
provenance. The manifest table now records it. Core and worker now require
explicit pytest evidence before offering pytest, and Poetry alone no longer
implies additional checks. Regression tests cover both findings.

The live suite and F-003 checkboxes remain open pending fresh complete results.

The updated automated matrix passed on 2026-12-28. Core reported 1,567 passed
and 2 skipped; evaluation locks reported 457 passed and 1 skipped.

A subsequent [streaming probe](../eval/18-language-agnostic.md) returned a
valid scenario A preview with `make check` through `auto:developers`.
The plan was not applied and three proposed agent slugs were refused.
This does not close the live evidence gate.

The [19 streaming preview](../eval/19-brownfield-and-legacy.md) reached
validation and was refused for missing separate before-change evidence.
The [18 B and C previews](../eval/18-language-agnostic.md) also remain
unresolved. The fresh suite gate is still open.

The plan-repair prompt now retains the defect reproduction directive after
the 19 validation failure. An automated regression covers the prompt.

A subsequent [24 streaming chat read](../eval/24-execution-assurance.md)
reported cut 1's blocked status and missing evidence using the project and
job ledger tools. This adds one chat read to the API probe, without a full
suite verdict.

The `s19streamfix3` preview still failed on recognition of read-only
reproduction evidence. The validator now covers the observed wording with
automated regression tests. A fresh successful live plan remains unverified.

The subsequent `s19streamfix4` preview passed validation with two leaves.
Its one-file fix restriction may omit one of the fixture's two defects.
No implementation was applied. The full live gate remains open.

The isolated 19 reproduction job succeeded, but closure refused its
unchanged-files criterion. The platform now verifies that explicit claim
against the named local Git revision. The recorded criterion was checked
locally; the complete legacy fix remains unverified.

Re-deciding the recorded reproduction against the updated platform closed it
without manual acceptance. The isolated implementation was dispatched.
The full automated matrix passed with 1,569 core tests and 2 skipped.

The implementation job failed with no diff after the developers-profile
provider attempts were exhausted. The after-change check remains unproven.

Static toolchains now share a catalog for Core discovery, Worker execution and
criterion inference. A synthetic entry is covered by tests in both applications.
The automated matrix passed on 2026-12-28, with 1,570 Core tests passed and 2
skipped. Evaluation locks passed with 458 tests and 1 skipped. The live gates
remain open.

Fresh isolated 24 API probe on 2026-12-28 rejected missing, failed and unrelated
evidence, uncovered requirements, unexplained deferral and an active-job
requeue. Python and Rust checks exited 0 with matching evidence fields.
The probe did not cover all chat and web surfaces or establish a full verdict.

A fresh 19 preview through `auto:developers` was refused after repair for a
reproduction leaf that also claimed a future file. The planner now explicitly
keeps repair paths in the later leaf. A live recheck remains necessary.

Freshness is covered by `project-context.test.ts`. Package moves are covered
by both `stable-package-checks.test.ts` suites. Discovery is bounded by the
Core scan limits and the Worker depth and directory limits. Catalog manifests
also participate in package identity.

The fresh 18 A preview exposed a false future-file dependency on a read-only
verification leaf. Validation now uses the dispatch write policy and recognizes
explicit inspection of existing paths. A regression failed before the fix and
passes afterwards. The B and C previews were refused by the model router.

The 18 A recheck and B/C previews could not complete through
`auto:developers`. The 19 recheck also received no assistant message after
provider timeouts. A bounded retry of the previously approved implementation
failed without a diff. These attempts do not close the live gate or F-003.
