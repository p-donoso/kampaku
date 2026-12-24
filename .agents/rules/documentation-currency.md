# Keep guidance current

Documentation, contributor skills, and repository rules are **part of the change**, not a follow-up. A
command, path, port, endpoint, or workflow that moved without its guidance is a stale instruction that a
later contributor will follow into a wall. This rule is the one that keeps the others honest.

## What owns what

| Information | Source of truth |
|---|---|
| Product, architecture, security, development, design, protocol, roadmap and evaluation docs | `docs/` (see [`docs/README.md`](../../docs/README.md)) |
| Contributor workflows (how to run, test, release, operate) | `.agents/skills/<name>/SKILL.md` |
| Repository invariants and decisions that apply to every change | `.agents/rules/*.md` |
| Runtime capabilities shipped to Kampaku agents | `packages/contracts/skills/` |
| Active evaluation status and gaps | each suite file and `docs/eval/results/BOARD.md` |

Do not copy one into another. A skill links to the doc; a rule states the invariant and links to the
procedure. Product/runtime skills never live in `.agents/`.

## What forces an update

Update the owning file **in the same change** when you:

- change a command, script, path, port, environment variable, API route, or file layout — search the whole
  repository for the old spelling: `rg -n "<old command or path>" .agents docs README.md`;
- add or rename a reusable contributor workflow — add or update its skill, list it in
  [`skills/README.md`](../skills/README.md), and link it from [`.agents/README.md`](../README.md);
- add, replace, or narrow a repository invariant — add or update a rule, list it in
  [`.agents/README.md`](../README.md), and say in the commit why the rule changed. Do not silently delete a
  rule that a measured failure produced;
- change product behavior — update the evaluation suite, its lock, and the board as
  [eval-suites-required.md](eval-suites-required.md) says;
- finish a suite, probe, or incident — record the lesson in the artifact that owns it as
  [learning-loop.md](learning-loop.md) says; a run whose learning is only in the chat is not closed;
- add a skill or rule — keep its frontmatter `name` equal to its directory/file name, give it a description
  that says when to use it, and make every relative link resolve from the file.

## Skills must work from a clean clone

A skill that depends on a tool outside this repository (a local harness, a model endpoint, a private board)
must say so and give a fallback that a contributor can run from a clean checkout. State the tool's location,
the command that checks whether it is available, and what to do when it is not. An instruction that only
works on one machine is not a repository skill.

## The check

```bash
npm run check:docs
```

It validates Markdown links across `docs/` and `.agents/`, skill frontmatter against directory names, that
every skill is indexed in `skills/README.md`, that every rule is indexed in `.agents/README.md`, the roadmap
specification metadata, and the evaluation board's shape and budget. Run it before every commit that touches
guidance.

A command in a skill or rule is a claim. Verify it with the tool's own `--help` or by running the referenced
script when you edit the sentence. When a task makes you discover a step the skill did not mention, add the
step before you finish — that is the main way these files stay true.
