# Repository skills

Store reusable workflows for contributors to this repository here, one directory per skill:

```text
.agents/skills/<skill-name>/SKILL.md
```

A repository skill describes a repeatable development workflow for contributors. It must be explicitly linked
from `.agents/README.md` when useful; these files are not runtime capabilities and are not loaded into Kampaku.
Keep product-facing Kampaku skills in `packages/contracts/skills/`; do not copy them here.

## Available skills

- [kampaku-cli](kampaku-cli/SKILL.md) — inspect and operate a local Kampaku instance through its CLI, including
  isolated evaluation runs.
- [kampaku-dependencies](kampaku-dependencies/SKILL.md) — audit and upgrade a project's dependencies through
  the worker's registry, installed-metadata, check, and install tools, with honest advisories, licenses, and
  compatibility answers.
- [kampaku-evals](kampaku-evals/SKILL.md) — run, author, and score product evaluation suites using the lab's
  protocols and evidence rules.
- [kampaku-roadmap](kampaku-roadmap/SKILL.md) — track roadmap deliverables in GitHub Projects while keeping
  strategy and technical acceptance criteria versioned in the repository.
- [kampaku-tests](kampaku-tests/SKILL.md) — run and author the repository's tests: targeted checks, the full
  matrix, SQLite fixtures, red-before locks, and load-sensitive timeouts.

Every directory here must contain a `SKILL.md` whose frontmatter `name` matches the directory, and must be
listed above. `npm run check:docs` enforces both, along with every relative link.
